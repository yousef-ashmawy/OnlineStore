import { randomBytes, randomUUID } from 'node:crypto'
import { orderMessage } from './email-messages.js'
import { lockProductSellers } from './postgres-sellers.js'
import { createSellerFulfillments } from './postgres-seller-fulfillment.js'
import { createShipmentAllocations } from './shipment-allocations.js'
import { CartPricingError, priceEgyptCart, readEgyptCart, validCartItems } from './egypt-cart.js'

// Shared transactional checkout for the PostgreSQL API.
export class CheckoutConflict extends Error {}

export async function createEgyptOrder(pool, { userId, idempotencyKey, customer, items, expectedQuote, paymentMethod = 'cash_on_delivery', feeEgp, deliveryVatBps, paymentMethods, paymentMode, productionCheckout = false }) {
  if (!userId || !/^[a-zA-Z0-9-]{1,128}$/.test(idempotencyKey || '')) throw new Error('Invalid checkout identity')
  if (!customer || !['name', 'email', 'address', 'phone'].every(k => typeof customer[k] === 'string' && customer[k].trim())) throw new Error('Invalid customer')
  if (!validCartItems(items)) throw new Error('Invalid items')
  if (!Number.isSafeInteger(feeEgp) || feeEgp < 0 || feeEgp > 1000000 || !Number.isSafeInteger(deliveryVatBps) || deliveryVatBps < 0 || deliveryVatBps > 10000 || !Array.isArray(paymentMethods) || !paymentMethods.includes(paymentMethod)) throw new Error('Invalid checkout configuration')
  if (!Array.isArray(expectedQuote?.lines) || JSON.stringify(items.map(i => [i.productId, i.quantity])) !== JSON.stringify(expectedQuote.lines.map(i => [i.productId, i.quantity]))) throw new CheckoutConflict('Checkout items do not match the quote.')
  const normalizedCustomer = Object.fromEntries(['name', 'email', 'address', 'phone'].map(k => [k, customer[k].trim()]))
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Serialize retries of the same key across API processes. Hash collisions only
    // reduce concurrency; the unique constraint remains the source of truth.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [idempotencyKey])
    const existing = (await client.query('SELECT * FROM orders WHERE idempotency_key = $1', [idempotencyKey])).rows[0]
    if (existing) {
      if (existing.user_id !== userId || existing.payment_method !== paymentMethod || existing.customer !== JSON.stringify(normalizedCustomer) || existing.egypt_quote !== JSON.stringify(expectedQuote)) throw new CheckoutConflict('This checkout was already submitted with different details.')
      await client.query('COMMIT')
      return { order: existing, created: false }
    }
    // Acquire locks in a stable order so overlapping bags do not deadlock.
    const ids = items.map(i => i.productId).sort()
    if (!await lockProductSellers(client, ids)) throw new CheckoutConflict('Product unavailable or insufficient stock.')
    const locked = await readEgyptCart(client, ids, true)
    let quote
    try {
      quote = priceEgyptCart(items, locked, { feeEgp, deliveryVatBps, paymentMethods, paymentMode })
    } catch (error) {
      if (error instanceof CartPricingError) throw new CheckoutConflict('Product unavailable or insufficient stock.')
      throw error
    }
    if (JSON.stringify(expectedQuote) !== JSON.stringify(quote)) throw new CheckoutConflict('Your total changed. Review your bag and try again.')
    const { lines, subtotalPiasters } = quote
    for (const line of lines) {
      const result = await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2 AND stock >= $1 AND active = 1', [line.quantity, line.productId])
      if (result.rowCount !== 1) throw new CheckoutConflict('Insufficient stock.')
    }
    const id = randomUUID(), token = randomBytes(32).toString('hex'), created = new Date().toISOString()
    const storedPaymentMode = paymentMethod === 'paymob' ? paymentMode ?? 'test' : null
    const inserted = await client.query('INSERT INTO orders (id, access_token, idempotency_key, customer, items, subtotal, status, created_at, user_id, stock_reserved, egypt_quote, payment_method, production_checkout, payment_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,$12,$13) RETURNING *', [id, token, idempotencyKey, JSON.stringify(normalizedCustomer), JSON.stringify(lines), subtotalPiasters / 100, 'pending', created, userId, JSON.stringify(quote), paymentMethod, productionCheckout === true, storedPaymentMode])
    await createSellerFulfillments(client, id, lines, created)
    await createShipmentAllocations(client, id, quote, locked, created)
    await client.query('INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), userId, 'order.created', id, created])
    // Only verified addresses receive notifications, as in the current API.
    const user = (await client.query('SELECT email, email_verified FROM users WHERE id = $1', [userId])).rows[0]
    if (user?.email_verified) { const message = orderMessage(id, 'order', 'pending'); await client.query('INSERT INTO notifications (id,recipient,subject,body,status,attempts,next_attempt,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), user.email, message.subject, message.body, 'pending', 0, Date.now(), created]) }
    await client.query('COMMIT')
    return { order: inserted.rows[0], created: true }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
}

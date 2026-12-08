import { randomBytes, randomUUID } from 'node:crypto'
import { orderMessage } from './email-messages.js'
export class LegacyOrderError extends Error { constructor(status, message) { super(message); this.status = status } }

// Kept for older clients; new Egypt customers use /api/egypt/orders.
export async function createLegacyOrder(pool, userId, key, customer, items) {
  if (!key || !/^[a-zA-Z0-9-]{1,128}$/.test(key)) throw new LegacyOrderError(400, 'A valid idempotency key is required.')
  if (!customer || typeof customer.name !== 'string' || !customer.name.trim() || customer.name.length > 120 || typeof customer.email !== 'string' || customer.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) || typeof customer.address !== 'string' || !customer.address.trim() || customer.address.length > 500) throw new LegacyOrderError(400, 'Enter a valid name, email and address.')
  if (!Array.isArray(items) || !items.length || items.length > 50 || items.some(i => !i || typeof i.productId !== 'string' || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 99) || new Set(items.map(i => i.productId)).size !== items.length) throw new LegacyOrderError(400, 'Invalid product or quantity.')
  const details = { name: customer.name.trim(), email: customer.email.trim(), address: customer.address.trim() }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key])
    const existing = (await client.query('SELECT * FROM orders WHERE idempotency_key=$1', [key])).rows[0]
    if (existing) {
      const previousItems = JSON.parse(existing.items).map(i => [i.productId, i.quantity])
      if (existing.user_id !== userId || existing.egypt_quote || existing.customer !== JSON.stringify(details) || JSON.stringify(previousItems) !== JSON.stringify(items.map(i => [i.productId, i.quantity]))) throw new LegacyOrderError(409, 'Order request conflict.')
      await client.query('COMMIT')
      return { order: existing, created: false }
    }
    const ids = items.map(i => i.productId).sort()
    // Seller prices are EGP; the legacy endpoint is AED and must never sell them.
    if ((await client.query('SELECT 1 FROM seller_products WHERE product_id=ANY($1::text[]) LIMIT 1', [ids])).rowCount) throw new LegacyOrderError(409, 'This product requires Egypt checkout.')
    const rows = (await client.query('SELECT * FROM products WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [ids])).rows
    const products = new Map(rows.map(p => [p.id, p]))
    const lines = items.map(item => {
      const stored = products.get(item.productId)
      if (!stored || stored.active !== 1 || stored.stock < item.quantity) throw new LegacyOrderError(409, 'Not enough stock for one or more products.')
      const p = JSON.parse(stored.data)
      if (!Number.isSafeInteger(p.price) || p.price < 1 || p.price > 1000000) throw new LegacyOrderError(400, 'Invalid product or quantity.')
      return { productId: p.id, name: p.name, unitPrice: p.price, quantity: item.quantity }
    })
    for (const line of lines) await client.query('UPDATE products SET stock=stock-$1 WHERE id=$2', [line.quantity, line.productId])
    const id = randomUUID(), accessToken = randomBytes(32).toString('hex'), now = new Date().toISOString(), subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)
    const order = (await client.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,stock_reserved) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,1) RETURNING *", [id,accessToken,key,JSON.stringify(details),JSON.stringify(lines),subtotal,now,userId])).rows[0]
    await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(),userId,'order.created',id,now])
    const user = (await client.query('SELECT email,email_verified FROM users WHERE id=$1', [userId])).rows[0]
    if (user?.email_verified) { const message = orderMessage(id, 'order', 'pending'); await client.query('INSERT INTO notifications VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(),user.email,message.subject,message.body,'pending',0,Date.now(),now]) }
    await client.query('COMMIT')
    return { order, created: true }
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
}

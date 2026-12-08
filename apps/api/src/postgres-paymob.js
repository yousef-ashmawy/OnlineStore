import { randomUUID } from 'node:crypto'
import { createPaymentIntention, classifyTransactionCallback } from './providers/paymob.js'
import { AdminActionError } from './postgres-admin.js'
import { paymentMessage } from './email-messages.js'
import { createDemoPaymobIntention } from './demo-paymob.js'

function hostedUrl(config, secret) {
  if (config.mode === 'simulation') return config.origin + '/api/demo/paymob-checkout/' + secret
  const url = new URL('https://eg.checkout.paymob.com/')
  url.searchParams.set('publicKey', config.publicKey)
  url.searchParams.set('clientSecret', secret)
  return url.href
}

async function audit(client, actor, action, target) {
  await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(), actor, action, target, new Date().toISOString()])
}

// A persisted initiating state prevents a timeout from triggering a second charge.
export async function startPaymob(pool, userId, orderId, config, createIntention = createPaymentIntention) {
  if (!config) throw new AdminActionError(503, 'Online payments are not configured.')
  const client = await pool.connect()
  const mode = config.mode ?? 'test'
  const expirationSeconds = 900
  let submitted = false
  try {
    await client.query('BEGIN')
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [orderId, userId])).rows[0]
    if (!order) throw new AdminActionError(404, 'Order not found.')
    if (order.status !== 'pending' || order.payment_method !== 'paymob' || !order.egypt_quote) throw new AdminActionError(409, 'This order cannot start an online payment.')
    if ((order.payment_mode ?? 'test') !== mode || (mode === 'live' && !order.production_checkout))
      throw new AdminActionError(409, 'Payment mode changed. Contact the store before retrying.')
    const existing = (await client.query('SELECT * FROM paymob_attempts WHERE order_id=$1', [orderId])).rows[0]
    if (existing) {
      if (existing.provider_mode === mode && Number(existing.integration_id) === config.integrationId &&
          existing.client_secret && ['ready','failed'].includes(existing.state) &&
          (existing.expires_at ? Date.parse(existing.expires_at) > Date.now() : existing.state === 'ready')) {
        await client.query('COMMIT')
        return hostedUrl(config, existing.client_secret)
      }
      throw new AdminActionError(409, 'Payment is already being processed or requires review. Check your order before retrying.')
    }
    const customer = JSON.parse(order.customer), quote = JSON.parse(order.egypt_quote), names = customer.name.trim().split(/\s+/), now = new Date().toISOString()
    if (!customer.phone || !Number.isSafeInteger(quote.totalPiasters) || quote.totalPiasters < 1) throw new AdminActionError(400, 'Valid billing details are required.')
    const expiresAt = new Date(Date.now() + expirationSeconds * 1000).toISOString()
    await client.query('INSERT INTO paymob_attempts (order_id,state,integration_id,amount_piasters,created_at,updated_at,provider_mode,expires_at) VALUES ($1,$2,$3,$4,$5,$5,$6,$7)', [orderId, 'initiating', config.integrationId, quote.totalPiasters, now, mode, expiresAt])
    await audit(client, userId, 'paymob.initiated', orderId)
    await client.query('COMMIT')
    submitted = true
    const result = mode === 'simulation' ? createDemoPaymobIntention() :
      await createIntention({ secretKey: config.secretKey, integrationId: config.integrationId, amountPiasters: quote.totalPiasters, reference: orderId, billing: { first_name: names[0], last_name: names.slice(1).join(' ') || names[0], email: customer.email, phone_number: customer.phone, street: customer.address, country: 'EG' }, notificationUrl: config.origin + '/api/paymob/callback', redirectionUrl: config.origin + '/#payment-return', expirationSeconds })
    if (!Number.isSafeInteger(result.orderId) || result.orderId < 1 || typeof result.clientSecret !== 'string' || !result.clientSecret) throw Error('Invalid intention response')
    await client.query('BEGIN')
    const updated = await client.query('UPDATE paymob_attempts SET state=$1,provider_order_id=$2,client_secret=$3,updated_at=$4 WHERE order_id=$5 AND state=$6', ['ready', result.orderId, result.clientSecret, new Date().toISOString(), orderId, 'initiating'])
    if (updated.rowCount !== 1) throw Error('Payment attempt changed')
    await audit(client, userId, 'paymob.ready', orderId)
    await client.query('COMMIT')
    return hostedUrl(config, result.clientSecret)
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (submitted) {
      await client.query("UPDATE paymob_attempts SET state='needs_review',updated_at=$1 WHERE order_id=$2 AND state='initiating'", [new Date().toISOString(), orderId]).catch(() => {})
      throw new AdminActionError(502, 'Payment could not be started. Contact the store before retrying.')
    }
    throw err
  } finally { client.release() }
}

export async function processPaymobCallback(pool, body, signature, config) {
  if (!config) throw new AdminActionError(503, 'Online payments are not configured.')
  const tx = body?.obj
  if (body?.type !== 'TRANSACTION' || !Number.isSafeInteger(tx?.order?.id)) throw new AdminActionError(400, 'Invalid callback.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const lookup = (await client.query('SELECT order_id FROM paymob_attempts WHERE provider_order_id=$1', [tx.order.id])).rows[0]
    if (!lookup) throw new AdminActionError(503, 'Payment attempt unavailable.')
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [lookup.order_id])).rows[0]
    const attempt = (await client.query('SELECT * FROM paymob_attempts WHERE order_id=$1 FOR UPDATE', [lookup.order_id])).rows[0]
    const mode = config.mode ?? 'test'
    if (!order || !attempt || attempt.provider_mode !== mode || (order.payment_mode ?? 'test') !== mode ||
        (mode === 'live' && !order.production_checkout)) throw new AdminActionError(409, 'Payment mode does not match.')
    let outcome
    try { outcome = classifyTransactionCallback(tx, signature, config.hmacSecret, { providerOrderId: Number(attempt.provider_order_id), integrationId: Number(attempt.integration_id), amountPiasters: Number(attempt.amount_piasters) }) } catch { throw new AdminActionError(400, 'Invalid callback.') }
    if (outcome.status === 'pending') { await client.query('COMMIT'); return }
    const prior = (await client.query('SELECT order_id,outcome FROM paymob_transactions WHERE transaction_id=$1', [outcome.transactionId])).rows[0]
    if (prior) {
      if (prior.order_id !== attempt.order_id || prior.outcome !== outcome.status) throw new AdminActionError(409, 'Conflicting transaction.')
      await client.query('COMMIT'); return
    }
    if (attempt.state === 'paid') {
      if (outcome.status === 'paid') {
        await client.query('INSERT INTO paymob_transactions (transaction_id,order_id,outcome,created_at) VALUES ($1,$2,$3,$4)', [outcome.transactionId, order.id, outcome.status, new Date().toISOString()])
        await audit(client, order.user_id, 'paymob.duplicate_charge_review', order.id)
      }
      await client.query('COMMIT')
      return
    }
    if (!['ready','failed'].includes(attempt.state) || order.status !== 'pending') throw new AdminActionError(409, 'Payment requires review.')
    await client.query('INSERT INTO paymob_transactions (transaction_id,order_id,outcome,created_at) VALUES ($1,$2,$3,$4)', [outcome.transactionId, order.id, outcome.status, new Date().toISOString()])
    await client.query("UPDATE paymob_attempts SET state=$1,client_secret=CASE WHEN $1='paid' THEN NULL ELSE client_secret END,updated_at=$2 WHERE order_id=$3", [outcome.status, new Date().toISOString(), order.id])
    await audit(client, order.user_id, 'paymob.' + outcome.status, order.id)
    const user = (await client.query('SELECT email,email_verified FROM users WHERE id=$1', [order.user_id])).rows[0]
    if (user?.email_verified) {
      const message = paymentMessage(order.id, outcome.status)
      await client.query('INSERT INTO notifications VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), user.email, message.subject, message.body, 'pending', 0, Date.now(), new Date().toISOString()])
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505') throw new AdminActionError(409, 'Conflicting transaction.')
    throw err
  } finally { client.release() }
}

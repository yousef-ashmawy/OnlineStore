import { createHmac, timingSafeEqual } from 'node:crypto'

// Paymob transaction processed callbacks; order matters. Null and missing fields
// are rejected rather than silently producing a valid-looking signature.
const fields = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success']
export function transactionMessage(transaction) {
  if (!transaction || typeof transaction !== 'object') throw new Error('Missing transaction')
  return fields.map(field => {
    const value = field.split('.').reduce((current, key) => current?.[key], transaction)
    if (value == null || !['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`Invalid callback field: ${field}`)
    return String(value)
  }).join('')
}
export function verifyTransactionCallback(transaction, signature, secret) {
  if (typeof secret !== 'string' || !secret || typeof signature !== 'string' || !/^[a-f\d]{128}$/i.test(signature)) return false
  try { const expected = createHmac('sha512', secret).update(transactionMessage(transaction)).digest(); return timingSafeEqual(expected, Buffer.from(signature, 'hex')) } catch { return false }
}

// Authenticate first, then bind the callback to a persisted payment attempt.
// The caller must still record transaction IDs atomically to prevent replays.
export function classifyTransactionCallback(transaction, signature, secret, attempt) {
  if (!verifyTransactionCallback(transaction, signature, secret)) throw new Error('Invalid Paymob signature')
  if (!attempt || !Number.isSafeInteger(attempt.providerOrderId) || !Number.isSafeInteger(attempt.integrationId) || !Number.isSafeInteger(attempt.amountPiasters) || attempt.amountPiasters < 1 || transaction.order?.id !== attempt.providerOrderId || transaction.integration_id !== attempt.integrationId || transaction.amount_cents !== attempt.amountPiasters || transaction.currency !== 'EGP') throw new Error('Paymob transaction does not match the payment attempt')
  if (!Number.isSafeInteger(transaction.id) || transaction.id < 1 || typeof transaction.pending !== 'boolean' || typeof transaction.success !== 'boolean' || transaction.is_standalone_payment !== true || transaction.is_auth !== false || transaction.is_capture !== false || transaction.is_voided !== false || transaction.is_refunded !== false || transaction.has_parent_transaction !== false || typeof transaction.error_occured !== 'boolean' || (transaction.error_occured && (transaction.success || transaction.pending))) throw new Error('Unsupported Paymob transaction')
  return { transactionId: transaction.id, status: transaction.pending ? 'pending' : transaction.success ? 'paid' : 'failed' }
}

// A timeout does not establish whether Paymob created the intention. Callers
// must persist and reconcile the reference before making another attempt.
export async function createPaymentIntention({ secretKey, integrationId, amountPiasters, reference, billing, notificationUrl, redirectionUrl, expirationSeconds = 900, fetchImpl = fetch }) {
  if (typeof secretKey !== 'string' || !secretKey.trim() || !Number.isSafeInteger(integrationId) || integrationId < 1) throw new Error('Paymob is not configured')
  if (!Number.isSafeInteger(amountPiasters) || amountPiasters < 1 || typeof reference !== 'string' || !reference.trim() || reference.length > 100) throw new Error('Invalid payment amount or reference')
  if (!billing || ['first_name', 'last_name', 'email', 'phone_number'].some(key => typeof billing[key] !== 'string' || !billing[key].trim())) throw new Error('Billing name, email and phone are required')
  for (const url of [notificationUrl, redirectionUrl]) { try { if (new URL(url).protocol !== 'https:') throw Error() } catch { throw new Error('Payment callback URLs must use HTTPS') } }
  const response = await fetchImpl('https://accept.paymob.com/v1/intention/', {
    method: 'POST',
    headers: { Authorization: `Token ${secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPiasters, currency: 'EGP', payment_methods: [integrationId], special_reference: reference, billing_data: billing, notification_url: notificationUrl, redirection_url: redirectionUrl, expiration: expirationSeconds }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error(`Paymob rejected the request (${response.status})`)
  const data = await response.json()
  if (typeof data.id !== 'string' || !data.id || typeof data.client_secret !== 'string' || !data.client_secret || !Number.isSafeInteger(data.intention_order_id) || data.intention_order_id < 1) throw new Error('Invalid Paymob response; reconcile before retrying')
  return { intentionId: data.id, orderId: data.intention_order_id, clientSecret: data.client_secret }
}

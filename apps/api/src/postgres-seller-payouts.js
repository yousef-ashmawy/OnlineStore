import { createHmac, randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'
import { paymobPayoutTransport, walletPhone } from './providers/paymob-payouts.js'
import { sellerItemValuePiasters } from './seller-payout-accounting.js'

const walletLimitPiasters = 6000000
const inProgress = new Set(['submitting', 'pending', 'review'])
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const cleanSecret = value => typeof value === 'string' && value.trim().length > 0

function walletsFromSecret(value) {
  const wallets = new Map()
  try {
    const config = JSON.parse(value)
    if (!config || Array.isArray(config) || typeof config !== 'object') return wallets
    for (const [id, wallet] of Object.entries(config)) {
      if (!validId.test(id) || !wallet || typeof wallet.name !== 'string' ||
          !wallet.name.trim() || wallet.name.length > 120 || /[\x00-\x1f\x7f]/.test(wallet.name) ||
          typeof wallet.phone !== 'string' || !walletPhone.test(wallet.phone)) return new Map()
      wallets.set(id, { name: wallet.name.trim(), phone: wallet.phone })
    }
    return wallets
  } catch {
    return wallets
  }
}

export function sellerPayoutSettings(env = process.env) {
  const credentials = {
    clientId: env.NOOR_PAYMOB_PAYOUT_CLIENT_ID,
    clientSecret: env.NOOR_PAYMOB_PAYOUT_CLIENT_SECRET,
    username: env.NOOR_PAYMOB_PAYOUT_USERNAME,
    password: env.NOOR_PAYMOB_PAYOUT_PASSWORD,
  }
  const production = env.NODE_ENV === 'production'
  const requested = env.NOOR_SELLER_PAYOUT_MODE === 'live'
  const recipients = walletsFromSecret(env.NOOR_PAYMOB_PAYOUT_WALLETS)
  const knownCredentials = Object.values(credentials).every(cleanSecret)
  const holdDays = Number(env.NOOR_SELLER_PAYOUT_HOLD_DAYS ?? 30)
  const validHold = Number.isSafeInteger(holdDays) && holdDays >= 1 && holdDays <= 365
  return {
    mode: requested && production && knownCredentials && recipients.size && validHold ? 'live' : 'disabled',
    requested, credentials, knownCredentials, recipients, validHold, holdDays,
    canReconcile: production && knownCredentials,
  }
}

export function payoutSettingsForAdmin(settings = sellerPayoutSettings()) {
  return { mode: settings.mode, configured: settings.knownCredentials && settings.recipients.size > 0,
    canReconcile: settings.canReconcile, holdDays: settings.validHold ? settings.holdDays : null }
}

async function transaction(pool, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }
}

const projection = (row, admin = false) => ({
  id: row.id, fulfillmentId: row.fulfillment_id, orderId: row.order_id,
  amountPiasters: Number(row.amount_piasters), currency: 'EGP', status: row.status,
  settlementReviewRequired: row.settlement_review_required, createdAt: row.created_at,
  ...(admin ? { sellerId: row.seller_id, collectionReference: row.collection_reference, providerReference: row.provider_reference, revision: row.revision } : {}),
})

async function audit(client, actor, action, id, now) {
  await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(), actor, action, id, now])
}

const candidateQuery = `
  SELECT f.id,f.order_id,f.seller_id,f.status AS fulfillment_status,f.items AS fulfillment_items,
    o.status AS order_status,o.production_checkout,o.payment_method,o.items AS order_items,o.egypt_quote,
    s.status AS seller_status,
    EXISTS(SELECT 1 FROM return_requests WHERE order_id=o.id) AS has_return,
    (SELECT created_at FROM audit_log WHERE action='order.delivered' AND target=o.id ORDER BY created_at DESC LIMIT 1) AS delivered_at
  FROM seller_fulfillments f JOIN orders o ON o.id=f.order_id JOIN seller_accounts s ON s.id=f.seller_id
  WHERE f.id=$1`

async function lockCandidate(client, fulfillmentId) {
  const lookup = (await client.query('SELECT order_id,seller_id FROM seller_fulfillments WHERE id=$1', [fulfillmentId])).rows[0]
  if (!lookup) throw new AdminActionError(404, 'Seller fulfillment not found.')
  await client.query('SELECT id FROM seller_accounts WHERE id=$1 FOR SHARE', [lookup.seller_id])
  await client.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [lookup.order_id])
  await client.query('SELECT id FROM seller_fulfillments WHERE id=$1 FOR UPDATE', [fulfillmentId])
  return (await client.query(candidateQuery, [fulfillmentId])).rows[0]
}

function eligibleRecipient(candidate, settings, amountPiasters) {
  if (!candidate?.production_checkout || candidate.payment_method !== 'cash_on_delivery') throw new AdminActionError(409, 'Live payouts currently require a production cash-on-delivery order.')
  if (candidate.seller_status !== 'active' || candidate.order_status !== 'delivered' || candidate.fulfillment_status !== 'delivered' || candidate.has_return)
    throw new AdminActionError(409, 'Payout requires an active seller, delivery of the order and seller shipment, and no return request.')
  const delivered = Date.parse(candidate.delivered_at)
  if (!Number.isFinite(delivered) || Date.now() - delivered < settings.holdDays * 86400000) throw new AdminActionError(409, 'The payout holding period has not elapsed.')
  const ceiling = sellerItemValuePiasters(candidate)
  if (!ceiling || amountPiasters > ceiling) throw new AdminActionError(409, 'The reviewed amount exceeds this seller’s eligible item total.')
  const recipient = settings.recipients.get(candidate.seller_id)
  if (!recipient) throw new AdminActionError(409, 'A verified payout wallet has not been configured for this seller.')
  return recipient
}

const fingerprint = (recipient, settings) => createHmac('sha256', settings.credentials.clientSecret)
  .update(JSON.stringify([recipient.name, recipient.phone])).digest('hex')

export async function listSellerPayouts(pool, userId = null) {
  if (!userId) return (await pool.query('SELECT * FROM seller_payouts ORDER BY created_at DESC,id LIMIT 200')).rows.map(row => projection(row, true))
  const { rows } = await pool.query(`
    SELECT p.* FROM seller_payouts p JOIN seller_accounts s ON s.id=p.seller_id
    WHERE s.user_id=$1 ORDER BY p.created_at DESC,p.id LIMIT 200
  `, [userId])
  return rows.map(row => projection(row))
}

export async function prepareSellerPayout(pool, actor, input, settings) {
  if (settings.mode !== 'live') throw new AdminActionError(409, 'Live seller payouts are disabled.')
  if (!input || Object.keys(input).some(key => !['fulfillmentId','amountPiasters','collectionReference'].includes(key)) ||
      typeof input.fulfillmentId !== 'string' || !validId.test(input.fulfillmentId) ||
      !Number.isSafeInteger(input.amountPiasters) || input.amountPiasters < 100 || input.amountPiasters > walletLimitPiasters ||
      typeof input.collectionReference !== 'string' || !/^[\w.\-/]{4,80}$/.test(input.collectionReference.trim()))
    throw new AdminActionError(400, 'Enter a fulfillment ID, a reviewed EGP amount and an internal COD reconciliation reference.')
  return transaction(pool, async client => {
    const { fulfillmentId, amountPiasters } = input
    const collectionReference = input.collectionReference.trim()
    const candidate = await lockCandidate(client, fulfillmentId)
    const recipient = eligibleRecipient(candidate, settings, amountPiasters)
    const digest = fingerprint(recipient, settings)
    const previous = (await client.query('SELECT * FROM seller_payouts WHERE fulfillment_id=$1 FOR UPDATE', [fulfillmentId])).rows[0]
    if (previous?.status === 'prepared' && Number(previous.amount_piasters) === amountPiasters &&
        previous.collection_reference === collectionReference && previous.recipient_fingerprint === digest) return projection(previous, true)
    if (previous && previous.status !== 'prepared') throw new AdminActionError(409, 'A payout has already been processed for this seller shipment.')
    const now = new Date().toISOString(), revision = randomUUID()
    const row = previous
      ? (await client.query('UPDATE seller_payouts SET amount_piasters=$1,collection_reference=$2,recipient_fingerprint=$3,revision=$4,updated_at=$5 WHERE id=$6 RETURNING *',
          [amountPiasters, collectionReference, digest, revision, now, previous.id])).rows[0]
      : (await client.query(`INSERT INTO seller_payouts (id,order_id,fulfillment_id,seller_id,amount_piasters,collection_reference,recipient_fingerprint,revision,status,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'prepared',$9,$9) RETURNING *`,
          [randomUUID(), candidate.order_id, fulfillmentId, candidate.seller_id, amountPiasters, collectionReference, digest, revision, now])).rows[0]
    await audit(client, actor, 'seller_payout.prepared', row.id, now)
    return projection(row, true)
  })
}

async function persistProviderState(pool, actor, id, result) {
  return transaction(pool, async client => {
    const current = (await client.query('SELECT * FROM seller_payouts WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!inProgress.has(current.status)) return projection(current, true)
    const reference = typeof result?.providerReference === 'string' && validId.test(result.providerReference) ? result.providerReference : null
    const matches = reference && (!current.provider_reference || current.provider_reference === reference)
    const verified = matches && ['pending', 'succeeded', 'failed'].includes(result.status)
    const status = verified ? result.status : (current.provider_reference && current.status === 'pending' ? 'pending' : 'review')
    if (status === current.status && (!verified || reference === current.provider_reference)) return projection(current, true)
    const now = new Date().toISOString()
    const updated = (await client.query('UPDATE seller_payouts SET status=$1, provider_reference=COALESCE(provider_reference,$2),updated_at=$3 WHERE id=$4 RETURNING *',
      [status, verified ? reference : null, now, id])).rows[0]
    await audit(client, actor, 'seller_payout.' + status, id, now)
    return projection(updated, true)
  })
}

export async function sendSellerPayout(pool, actor, id, input, settings, provider = paymobPayoutTransport(settings.credentials)) {
  if (settings.mode !== 'live') throw new AdminActionError(409, 'Live seller payouts are disabled.')
  if (!input || Object.keys(input).length !== 3 || input.confirmed !== true || !Number.isSafeInteger(input.amountPiasters) ||
      typeof input.revision !== 'string' || !validId.test(input.revision))
    throw new AdminActionError(400, 'Confirm the reviewed payout amount before sending.')
  const reserved = await transaction(pool, async client => {
    const lookup = (await client.query('SELECT fulfillment_id FROM seller_payouts WHERE id=$1', [id])).rows[0]
    if (!lookup) throw new AdminActionError(404, 'Payout not found.')
    const candidate = await lockCandidate(client, lookup.fulfillment_id)
    const row = (await client.query('SELECT * FROM seller_payouts WHERE id=$1 FOR UPDATE', [id])).rows[0]
    const amountPiasters = Number(row.amount_piasters)
    if (row.status !== 'prepared') return { payout: projection(row, true) }
    if (amountPiasters !== input.amountPiasters || row.revision !== input.revision) throw new AdminActionError(409, 'Review the current payout details before sending.')
    const recipient = eligibleRecipient(candidate, settings, amountPiasters)
    if (row.recipient_fingerprint !== fingerprint(recipient, settings)) throw new AdminActionError(409, 'Payout wallet configuration has changed. Review the payout again.')
    const now = new Date().toISOString()
    await client.query("UPDATE seller_payouts SET status='submitting',updated_at=$1 WHERE id=$2", [now, id])
    await audit(client, actor, 'seller_payout.submitting', id, now)
    return { recipient, amountPiasters }
  })
  if (reserved.payout) return reserved.payout
  let result
  try { result = await provider.send({ reference: id, amountPiasters: reserved.amountPiasters, recipient: reserved.recipient }) }
  catch { result = { status: 'review' } }
  return persistProviderState(pool, actor, id, result)
}

export async function reconcileSellerPayout(pool, actor, id, settings, provider = paymobPayoutTransport(settings.credentials)) {
  if (!settings.canReconcile) throw new AdminActionError(409, 'Paymob payout inquiry is unavailable.')
  const row = (await pool.query('SELECT * FROM seller_payouts WHERE id=$1', [id])).rows[0]
  if (!row) throw new AdminActionError(404, 'Payout not found.')
  if (!inProgress.has(row.status)) return projection(row, true)
  let result
  try { result = await provider.inquire({ reference: id, amountPiasters: Number(row.amount_piasters) }) }
  catch { throw new AdminActionError(502, 'Paymob payout inquiry is temporarily unavailable.') }
  return persistProviderState(pool, actor, id, result)
}

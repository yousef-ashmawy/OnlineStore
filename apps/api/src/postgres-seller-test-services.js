import { randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'
import { sellerItemValuePiasters } from './seller-payout-accounting.js'

const policy = 'gross_items_no_fees_no_delivery'
async function transaction(pool, fn) { const client = await pool.connect(); try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() } }
async function sellerFor(client, userId) { const seller = (await client.query("SELECT id FROM seller_accounts WHERE user_id=$1 AND status='active' FOR SHARE", [userId])).rows[0]; if (!seller) throw new AdminActionError(403, 'An active seller account is required.'); return seller }
const bookingView = row => ({ id:row.id, fulfillmentId:row.fulfillment_id, status:'simulated', carrier:'Zanqela test courier', trackingNumber:row.tracking_number, trackingUrl:'', createdAt:row.created_at })
const payoutView = (row, admin = false) => ({ id:row.id, fulfillmentId:row.fulfillment_id, orderId:row.order_id, ...(admin ? {sellerId:row.seller_id} : {}), amountPiasters:Number(row.amount_piasters), currency:'EGP', status:row.status, policy, createdAt:row.created_at })
async function audit(client, actor, action, target) { await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(),actor,action,target,new Date().toISOString()]) }

export function testServiceSettings(env = process.env) {
  const local = env.NODE_ENV !== 'production' && env.NOOR_POSTGRES_PREVIEW === 'true' && env.NOOR_HOST === '127.0.0.1'
  const raw = env.NOOR_TEST_PAYOUT_HOLD_DAYS
  const holdDays = raw !== undefined && /^(0|[1-9]\d{0,2})$/.test(raw) && Number(raw) <= 365 ? Number(raw) : 30
  return { courierEnabled: local && env.NOOR_TEST_COURIER_ENABLED === 'true', payoutsEnabled: local && env.NOOR_TEST_PAYOUTS_ENABLED === 'true', holdDays: local ? holdDays : 30 }
}
export async function listTestBookings(pool, userId) { return transaction(pool, async client => { const seller=await sellerFor(client,userId); return (await client.query('SELECT b.* FROM test_courier_bookings b JOIN seller_fulfillments f ON f.id=b.fulfillment_id WHERE f.seller_id=$1 ORDER BY b.created_at DESC,b.id',[seller.id])).rows.map(bookingView) }) }
export async function bookTestCourier(pool, userId, fulfillmentId) { return transaction(pool, async client => {
  const seller = await sellerFor(client,userId)
  const lookup = (await client.query('SELECT order_id FROM seller_fulfillments WHERE id=$1 AND seller_id=$2',[fulfillmentId,seller.id])).rows[0]
  if (!lookup) throw new AdminActionError(404,'Fulfillment not found.')
  const order = (await client.query('SELECT id,status,payment_method FROM orders WHERE id=$1 FOR UPDATE',[lookup.order_id])).rows[0]
  const fulfillment = (await client.query('SELECT * FROM seller_fulfillments WHERE id=$1 AND seller_id=$2 FOR UPDATE',[fulfillmentId,seller.id])).rows[0]
  if (!order || !fulfillment || order.status === 'cancelled') throw new AdminActionError(409,'This order cannot be booked.')
  if ((await client.query("SELECT 1 FROM seller_bosta_bookings WHERE fulfillment_id=$1 AND state IN ('submitting','booked','needs_review')",[fulfillmentId])).rowCount) throw new AdminActionError(409,'A live courier booking requires store review.')
  if (order.payment_method === 'paymob' && !(await client.query("SELECT 1 FROM paymob_attempts WHERE order_id=$1 AND state='paid'",[order.id])).rowCount) throw new AdminActionError(409,'Online payment is not confirmed.')
  if (!['cash_on_delivery','paymob'].includes(order.payment_method)) throw new AdminActionError(409,'This order is not eligible.')
  const existing = (await client.query('SELECT * FROM test_courier_bookings WHERE fulfillment_id=$1',[fulfillmentId])).rows[0]
  if (existing) return { booking:bookingView(existing), created:false }
  if (!['confirmed','shipped'].includes(order.status) || fulfillment.status !== 'pending') throw new AdminActionError(409,'The site must confirm the order and the shipment must be pending.')
  const id=randomUUID(), tracking='ZQ-TEST-' + randomUUID().replaceAll('-','').toUpperCase(), now=new Date().toISOString()
  const row=(await client.query('INSERT INTO test_courier_bookings VALUES ($1,$2,$3,$4) RETURNING *',[id,fulfillmentId,tracking,now])).rows[0]
  await audit(client,userId,'test_courier.booked',fulfillmentId)
  return { booking:bookingView(row), created:true }
}) }

export function calculateTestPayoutEligibility(row, holdDays, now = Date.now()) {
  if (!row) return {eligible:false,reason:'not_found'}
  if (row.existing_id) return {eligible:false,reason:'already_recorded'}
  if (row.seller_status !== 'active') return {eligible:false,reason:'seller_suspended'}
  if (!row.egypt_quote) return {eligible:false,reason:'not_egypt'}
  if (row.order_status !== 'delivered' || row.fulfillment_status !== 'delivered') return {eligible:false,reason:'not_delivered'}
  if (row.payment_method !== 'cash_on_delivery' && !(row.payment_method === 'paymob' && row.payment_status === 'paid')) return {eligible:false,reason:'payment_unconfirmed'}
  if (row.has_return) return {eligible:false,reason:'return_exists'}
  const delivered = Date.parse(row.delivered_at)
  if (!Number.isFinite(delivered) || delivered > now || now - delivered < holdDays * 86400000) return {eligible:false,reason:'hold_period'}
  const amountPiasters = sellerItemValuePiasters(row)
  if (!amountPiasters) return {eligible:false,reason:'invalid_snapshot'}
  return {eligible:true,reason:'eligible',amountPiasters}
}
const eligibilityQuery = `SELECT f.id,f.order_id,f.seller_id,f.status AS fulfillment_status,f.items AS fulfillment_items,o.items AS order_items,o.egypt_quote,o.status AS order_status,o.payment_method,s.status AS seller_status,
 (SELECT state FROM paymob_attempts WHERE order_id=o.id) AS payment_status,
 EXISTS(SELECT 1 FROM return_requests WHERE order_id=o.id) AS has_return,
 (SELECT created_at FROM audit_log WHERE action='order.delivered' AND target=o.id ORDER BY created_at DESC LIMIT 1) AS delivered_at,
 (SELECT id FROM test_seller_payouts WHERE fulfillment_id=f.id) AS existing_id
 FROM seller_fulfillments f JOIN orders o ON o.id=f.order_id JOIN seller_accounts s ON s.id=f.seller_id WHERE f.id=$1`
export async function getTestPayoutEligibility(pool, fulfillmentId, holdDays) {
  const row=(await pool.query(eligibilityQuery,[fulfillmentId])).rows[0]
  if (!row) throw new AdminActionError(404,'Fulfillment not found.')
  return calculateTestPayoutEligibility(row,holdDays)
}
export async function listTestPayouts(pool, userId = null) {
  if (userId) return transaction(pool, async client => { const seller=await sellerFor(client,userId); return (await client.query('SELECT * FROM test_seller_payouts WHERE seller_id=$1 ORDER BY created_at DESC,id',[seller.id])).rows.map(row => payoutView(row)) })
  return (await pool.query('SELECT * FROM test_seller_payouts ORDER BY created_at DESC,id')).rows.map(row => payoutView(row,true))
}
export async function recordTestPayout(pool, actor, fulfillmentId, holdDays) { return transaction(pool, async client => {
  const lookup=(await client.query('SELECT order_id,seller_id FROM seller_fulfillments WHERE id=$1',[fulfillmentId])).rows[0]
  if (!lookup) throw new AdminActionError(404,'Fulfillment not found.')
  await client.query('SELECT id FROM seller_accounts WHERE id=$1 FOR SHARE',[lookup.seller_id])
  await client.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE',[lookup.order_id])
  await client.query('SELECT id FROM seller_fulfillments WHERE id=$1 FOR UPDATE',[fulfillmentId])
  const existing=(await client.query('SELECT * FROM test_seller_payouts WHERE fulfillment_id=$1',[fulfillmentId])).rows[0]
  if (existing) return { payout:payoutView(existing,true), created:false }
  const row=(await client.query(eligibilityQuery,[fulfillmentId])).rows[0], eligibility=calculateTestPayoutEligibility(row,holdDays)
  if (!eligibility.eligible) throw new AdminActionError(409,'Test payout is not eligible: ' + eligibility.reason)
  const now=new Date().toISOString()
  const payout=(await client.query("INSERT INTO test_seller_payouts (id,fulfillment_id,order_id,seller_id,amount_piasters,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,'simulated',$6,$6) RETURNING *",[randomUUID(),fulfillmentId,row.order_id,row.seller_id,eligibility.amountPiasters,now])).rows[0]
  await audit(client,actor,'test_payout.recorded',fulfillmentId)
  return {payout:payoutView(payout,true),created:true}
}) }

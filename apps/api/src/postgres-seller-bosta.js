import { randomUUID } from 'node:crypto'
import { createBostaDelivery } from './providers/bosta.js'
import { AdminActionError } from './postgres-admin.js'
import { reviewedShipmentAllocation, shipmentCollectionPiasters } from './shipment-allocations.js'

const bookingView = row => ({ fulfillmentId:row.fulfillment_id, state:row.state, trackingNumber:row.tracking_number, mode:'live', createdAt:row.created_at, updatedAt:row.updated_at })
const locationView = row => row ? { businessLocationId:row.business_location_id, verifiedAt:row.verified_at } : null
async function transaction(pool, fn) { const client=await pool.connect(); try { await client.query('BEGIN'); const result=await fn(client); await client.query('COMMIT'); return result } catch(err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() } }
async function audit(client, actor, action, id) { await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)',[randomUUID(),actor,action,id,new Date().toISOString()]) }

// Live seller booking is a deliberately narrow, explicit production opt-in.
export function sellerBostaConfig(env=process.env) {
  if (env.NODE_ENV !== 'production' || env.NOOR_BOSTA_ENABLED !== 'true' || env.NOOR_BOSTA_SELLER_MODE !== 'live' || env.NOOR_BOSTA_SELLER_COD_POLICY !== 'platform_collects_per_shipment' || typeof env.NOOR_BOSTA_API_KEY !== 'string' || !env.NOOR_BOSTA_API_KEY.trim()) return null
  return {apiKey:env.NOOR_BOSTA_API_KEY,allowPrepaid:env.NOOR_BOSTA_SELLER_PREPAID_ENABLED==='true'}
}
export async function getSellerBostaLocation(pool, sellerId) {
  const seller=(await pool.query('SELECT id FROM seller_accounts WHERE id=$1',[sellerId])).rows[0]
  if (!seller) throw new AdminActionError(404,'Seller not found.')
  return locationView((await pool.query('SELECT business_location_id,verified_at FROM seller_bosta_locations WHERE seller_id=$1',[sellerId])).rows[0])
}
export async function setSellerBostaLocation(pool, actor, sellerId, input) {
  if (!input || Object.keys(input).some(key=>!['businessLocationId','verifiedWithBosta'].includes(key)) || input.verifiedWithBosta !== true || typeof input.businessLocationId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(input.businessLocationId)) throw new AdminActionError(400,'Enter a Bosta pickup location verified with Bosta.')
  return transaction(pool,async client => {
    if (!(await client.query('SELECT id FROM seller_accounts WHERE id=$1 FOR UPDATE',[sellerId])).rowCount) throw new AdminActionError(404,'Seller not found.')
    if ((await client.query("SELECT 1 FROM seller_bosta_bookings b JOIN seller_fulfillments f ON f.id=b.fulfillment_id WHERE f.seller_id=$1 AND b.state IN ('submitting','needs_review') LIMIT 1",[sellerId])).rowCount) throw new AdminActionError(409,'Reconcile outstanding bookings before changing this pickup location.')
    const now=new Date().toISOString()
    const row=(await client.query('INSERT INTO seller_bosta_locations (seller_id,business_location_id,verified_by,verified_at) VALUES ($1,$2,$3,$4) ON CONFLICT (seller_id) DO UPDATE SET business_location_id=EXCLUDED.business_location_id,verified_by=EXCLUDED.verified_by,verified_at=EXCLUDED.verified_at RETURNING business_location_id,verified_at',[sellerId,input.businessLocationId,actor,now])).rows[0]
    await audit(client,actor,'seller_bosta.location_verified',sellerId); return locationView(row)
  })
}
export async function sellerBostaCapabilities(pool,userId,config) {
  const row=(await pool.query('SELECT s.status,EXISTS(SELECT 1 FROM seller_bosta_locations l WHERE l.seller_id=s.id) AS location_configured FROM seller_accounts s WHERE s.user_id=$1',[userId])).rows[0]
  if (!row || row.status !== 'active') throw new AdminActionError(403,'An active seller account is required.')
  return { liveEnabled:!!config, locationConfigured:row.location_configured }
}
export async function listSellerBostaBookings(pool,userId) {
  const seller=(await pool.query("SELECT id FROM seller_accounts WHERE user_id=$1 AND status='active'",[userId])).rows[0]
  if (!seller) throw new AdminActionError(403,'An active seller account is required.')
  return (await pool.query('SELECT b.* FROM seller_bosta_bookings b JOIN seller_fulfillments f ON f.id=b.fulfillment_id WHERE f.seller_id=$1 ORDER BY b.created_at DESC,b.fulfillment_id',[seller.id])).rows.map(bookingView)
}
export async function listSiteSellerBostaBookings(pool) {
  return (await pool.query('SELECT b.*,f.order_id,f.seller_id,f.status AS fulfillment_status,o.status AS order_status FROM seller_bosta_bookings b JOIN seller_fulfillments f ON f.id=b.fulfillment_id JOIN orders o ON o.id=f.order_id ORDER BY b.created_at DESC,b.fulfillment_id')).rows.map(row => ({...bookingView(row),orderId:row.order_id,sellerId:row.seller_id,fulfillmentStatus:row.fulfillment_status,orderStatus:row.order_status}))
}
export async function bookSellerBosta(pool,userId,fulfillmentId,input,config,createDelivery=createBostaDelivery) {
  if (!config) throw new AdminActionError(503,'Live seller courier is not configured.')
  if (!input || Object.keys(input).some(key=>!['city','districtId'].includes(key)) || typeof input.city !== 'string' || !input.city.trim() || input.city.length>100 || typeof input.districtId !== 'string' || !input.districtId.trim() || input.districtId.length>100) throw new AdminActionError(400,'Enter a Bosta city and district.')
  const client=await pool.connect(), key='seller-bosta:'+fulfillmentId; let locked=false,submitted=false
  try {
    locked=(await client.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',[key])).rows[0].ok
    if (!locked) throw new AdminActionError(409,'A courier booking is already in progress.')
    await client.query('BEGIN')
    const seller=(await client.query("SELECT id FROM seller_accounts WHERE user_id=$1 AND status='active' FOR SHARE",[userId])).rows[0]
    if (!seller) throw new AdminActionError(403,'An active seller account is required.')
    const ref=(await client.query('SELECT order_id FROM seller_fulfillments WHERE id=$1 AND seller_id=$2',[fulfillmentId,seller.id])).rows[0]
    if (!ref) throw new AdminActionError(404,'Fulfillment not found.')
    const order=(await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[ref.order_id])).rows[0]
    const fulfillment=(await client.query('SELECT * FROM seller_fulfillments WHERE id=$1 AND seller_id=$2 FOR UPDATE',[fulfillmentId,seller.id])).rows[0]
    const existing=(await client.query('SELECT * FROM seller_bosta_bookings WHERE fulfillment_id=$1 FOR UPDATE',[fulfillmentId])).rows[0]
    if (existing?.state === 'booked') { await client.query('COMMIT'); return {booking:bookingView(existing),created:false} }
    if (existing && existing.state !== 'not_booked') throw new AdminActionError(409,'Reconcile the previous courier attempt before retrying.')
    if (!order || !fulfillment || !['confirmed','shipped'].includes(order.status) || fulfillment.status !== 'pending' || fulfillment.tracking_number) throw new AdminActionError(409,'The confirmed fulfillment is not eligible for booking.')
    if ((await client.query('SELECT 1 FROM test_courier_bookings WHERE fulfillment_id=$1',[fulfillmentId])).rowCount) throw new AdminActionError(409,'A simulated booking already exists for this fulfillment.')
    const allocation=await reviewedShipmentAllocation(client,order.id,fulfillmentId)
    const codPiasters=await shipmentCollectionPiasters(client,order,allocation,config.allowPrepaid===true)
    const pickup=(await client.query('SELECT business_location_id FROM seller_bosta_locations WHERE seller_id=$1',[seller.id])).rows[0]
    if (!pickup) throw new AdminActionError(409,'The store must verify a Bosta pickup location first.')
    const customer=JSON.parse(order.customer), names=typeof customer.name === 'string' ? customer.name.trim().split(/\s+/) : []
    if (!names[0] || typeof customer.phone !== 'string' || !customer.phone.trim() || typeof customer.address !== 'string' || customer.address.trim().length<6) throw new AdminActionError(409,'The delivery address requires store review.')
    const payload={type:10,cod:codPiasters/100,businessReference:fulfillmentId,businessLocationId:pickup.business_location_id,receiver:{firstName:names[0],lastName:names.slice(1).join(' ') || names[0],phone:customer.phone,...(customer.email ? {email:customer.email} : {})},dropOffAddress:{city:input.city.trim(),districtId:input.districtId.trim(),firstLine:customer.address}}
    const now=new Date().toISOString()
    if (existing) await client.query("UPDATE seller_bosta_bookings SET state='submitting',tracking_number=NULL,updated_at=$1 WHERE fulfillment_id=$2",[now,fulfillmentId])
    else await client.query("INSERT INTO seller_bosta_bookings (fulfillment_id,state,created_at,updated_at) VALUES ($1,'submitting',$2,$2)",[fulfillmentId,now])
    await audit(client,userId,'seller_bosta.submitted',fulfillmentId); await client.query('COMMIT'); submitted=true
    const response=await createDelivery({apiKey:config.apiKey,environment:'production',payload})
    const tracking=response?.data?.trackingNumber
    if (typeof tracking !== 'string' || !tracking.trim() || tracking.length>120) throw Error('Missing tracking number')
    await client.query('BEGIN')
    const updated=(await client.query("UPDATE seller_bosta_bookings SET state='booked',tracking_number=$1,updated_at=$2 WHERE fulfillment_id=$3 AND state='submitting' RETURNING *",[tracking.trim(),new Date().toISOString(),fulfillmentId])).rows[0]
    if (!updated) throw Error('Booking changed')
    await audit(client,userId,'seller_bosta.booked',fulfillmentId); await client.query('COMMIT'); return {booking:bookingView(updated),created:true}
  } catch(err) {
    await client.query('ROLLBACK').catch(() => {})
    if (submitted) { await client.query("UPDATE seller_bosta_bookings SET state='needs_review',updated_at=$1 WHERE fulfillment_id=$2 AND state='submitting'",[new Date().toISOString(),fulfillmentId]).catch(() => {}); throw new AdminActionError(502,'Courier booking requires store review before retrying.') }
    throw err
  } finally { if (locked) await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]).catch(() => {}); client.release() }
}
export async function reconcileSellerBosta(pool,actor,fulfillmentId,input) {
  if (!input || Object.keys(input).some(key=>!['outcome','trackingNumber','checkedBosta'].includes(key)) || input.checkedBosta !== true || !['booked','not_booked'].includes(input.outcome) || (input.outcome==='booked' && (typeof input.trackingNumber !== 'string' || !input.trackingNumber.trim() || input.trackingNumber.length>120))) throw new AdminActionError(400,'Confirm the outcome after checking Bosta.')
  return transaction(pool,async client => {
    const lock=(await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',['seller-bosta:'+fulfillmentId])).rows[0].ok
    if (!lock) throw new AdminActionError(409,'This booking cannot be reconciled now.')
    const row=(await client.query('SELECT * FROM seller_bosta_bookings WHERE fulfillment_id=$1 FOR UPDATE',[fulfillmentId])).rows[0]
    if (!row) throw new AdminActionError(404,'Booking not found.')
    if (!['submitting','needs_review'].includes(row.state)) throw new AdminActionError(409,'This booking cannot be reconciled now.')
    const result=(await client.query('UPDATE seller_bosta_bookings SET state=$1,tracking_number=$2,updated_at=$3 WHERE fulfillment_id=$4 RETURNING *',[input.outcome,input.outcome==='booked'?input.trackingNumber.trim():null,new Date().toISOString(),fulfillmentId])).rows[0]
    await audit(client,actor,'seller_bosta.reconciled_'+input.outcome,fulfillmentId); return bookingView(result)
  })
}

// Booking is not proof of pickup or delivery. Until an authenticated Bosta
// status feed is verified, a site administrator must explicitly check Bosta.
export async function verifySellerBostaStatus(pool,actor,fulfillmentId,input) {
  if (!input || Object.keys(input).some(key=>!['status','checkedBosta'].includes(key)) || input.checkedBosta !== true || !['shipped','delivered'].includes(input.status)) throw new AdminActionError(400,'Confirm the shipment status after checking Bosta.')
  return transaction(pool,async client => {
    const lock=(await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',['seller-bosta:'+fulfillmentId])).rows[0].ok
    if (!lock) throw new AdminActionError(409,'This booking cannot be updated now.')
    const ref=(await client.query('SELECT order_id FROM seller_fulfillments WHERE id=$1',[fulfillmentId])).rows[0]
    if (!ref) throw new AdminActionError(404,'Fulfillment not found.')
    const order=(await client.query('SELECT id,status FROM orders WHERE id=$1 FOR UPDATE',[ref.order_id])).rows[0]
    const fulfillment=(await client.query('SELECT * FROM seller_fulfillments WHERE id=$1 FOR UPDATE',[fulfillmentId])).rows[0]
    const booking=(await client.query('SELECT * FROM seller_bosta_bookings WHERE fulfillment_id=$1 FOR UPDATE',[fulfillmentId])).rows[0]
    if (!order || !fulfillment || !booking) throw new AdminActionError(404,'Booking not found.')
    if (booking.state !== 'booked' || !booking.tracking_number || order.status === 'cancelled') throw new AdminActionError(409,'The booking must be reconciled first.')
    if (fulfillment.status === input.status) return bookingView(booking)
    if (!['confirmed','shipped'].includes(order.status) || (fulfillment.status === 'pending' && input.status !== 'shipped') || (fulfillment.status === 'shipped' && input.status !== 'delivered') || !['pending','shipped'].includes(fulfillment.status)) throw new AdminActionError(409,'Invalid shipment transition.')
    await client.query('UPDATE seller_fulfillments SET status=$1,carrier=$2,tracking_number=$3,tracking_url=$4,updated_at=$5 WHERE id=$6',[input.status,'Bosta',booking.tracking_number,'',new Date().toISOString(),fulfillmentId])
    await audit(client,actor,'seller_bosta.verified_'+input.status,fulfillmentId)
    return bookingView(booking)
  })
}

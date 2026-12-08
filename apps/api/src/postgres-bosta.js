import { randomUUID } from 'node:crypto'
import { createBostaDelivery } from './providers/bosta.js'
import { AdminActionError } from './postgres-admin.js'
import { reviewedShipmentAllocation, shipmentCollectionPiasters } from './shipment-allocations.js'
import { sellerBostaConfig } from './postgres-seller-bosta.js'
const lockKey = id => 'bosta:' + id
async function audit(client, actor, action, target) { await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(),actor,action,target,new Date().toISOString()]) }
export async function bookBosta(pool, actor, id, { city, districtId }, apiKey, createDelivery = createBostaDelivery, mixedConfig = sellerBostaConfig()) {
  if (!apiKey) throw new AdminActionError(503, 'Bosta delivery is not configured.')
  city = typeof city === 'string' ? city.trim() : ''; districtId = typeof districtId === 'string' ? districtId.trim() : ''
  const client = await pool.connect(); let locked = false, submitted = false
  try {
    locked = (await client.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok', [lockKey(id)])).rows[0].ok
    if (!locked) throw new AdminActionError(409, 'A Bosta booking has already been attempted. Reconcile it before taking further action.')
    await client.query('BEGIN')
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!order) throw new AdminActionError(404, 'Order not found.')
    const sellerOrder=(await client.query('SELECT 1 FROM seller_fulfillments WHERE order_id=$1', [id])).rowCount > 0
    const previous=(await client.query('SELECT state FROM bosta_bookings WHERE order_id=$1', [id])).rows[0]
    if (sellerOrder && previous?.state==='booked' && order.shipment && order.status!=='cancelled') { await client.query('COMMIT'); return order }
    if (!['confirmed','shipped'].includes(order.status) || !order.egypt_quote || order.shipment) throw new AdminActionError(409, 'Only confirmed Egypt orders without a shipment can be booked.')
    let mixedAmount=null
    if (sellerOrder) {
      const platform=(await client.query('SELECT status FROM platform_fulfillments WHERE order_id=$1 FOR UPDATE',[id])).rows[0]
      if (!platform || platform.status!=='pending' || !mixedConfig || order.production_checkout!==true) throw new AdminActionError(409, 'The platform shipment is not eligible for booking.')
      const allocation=await reviewedShipmentAllocation(client,id,null)
      mixedAmount=await shipmentCollectionPiasters(client,order,allocation,mixedConfig.allowPrepaid===true)
    } else if (order.payment_method !== 'cash_on_delivery' || order.status !== 'confirmed') throw new AdminActionError(409, 'Only confirmed Egypt cash-on-delivery orders can be booked.')
    if (previous) throw new AdminActionError(409, 'A Bosta booking has already been attempted. Reconcile it before taking further action.')
    const customer = JSON.parse(order.customer), quote = JSON.parse(order.egypt_quote)
    const codPiasters=mixedAmount ?? quote.totalPiasters
    if (!city || city.length > 100 || !districtId || districtId.length > 100 || typeof customer.phone !== 'string' || !customer.phone || customer.address.length < 6 || !Number.isSafeInteger(codPiasters) || codPiasters < 0 || codPiasters > 3000000) throw new AdminActionError(400, 'A valid Bosta city, district, customer phone, address and COD amount are required.')
    const names = customer.name.trim().split(/\s+/), now = new Date().toISOString()
    const payload = { type: 10, cod: codPiasters / 100, businessReference: id, receiver: { firstName:names[0],lastName:names.slice(1).join(' ') || names[0],phone:customer.phone,email:customer.email }, dropOffAddress:{city,districtId,firstLine:customer.address} }
    await client.query('INSERT INTO bosta_bookings (order_id,state,created_at,updated_at) VALUES ($1,$2,$3,$3)', [id,'submitting',now]); await audit(client,actor,'bosta.booking_started',id); await client.query('COMMIT'); submitted = true
    const response = await createDelivery({ apiKey, environment:'production', payload })
    const tracking = response?.data?.trackingNumber
    if (typeof tracking !== 'string' || !tracking.trim() || tracking.length > 120) throw Error('Missing tracking number')
    const shipment = { carrier:'Bosta',trackingNumber:tracking.trim(),trackingUrl:'' }
    await client.query('BEGIN')
    await client.query('UPDATE bosta_bookings SET state=$1,tracking_number=$2,updated_at=$3 WHERE order_id=$4', ['booked',shipment.trackingNumber,new Date().toISOString(),id])
    const result = (await client.query('UPDATE orders SET shipment=$1 WHERE id=$2 RETURNING *', [JSON.stringify(shipment),id])).rows[0]
    await audit(client,actor,'bosta.booked',id); await client.query('COMMIT'); return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (submitted) { await client.query("UPDATE bosta_bookings SET state='needs_review',updated_at=$1 WHERE order_id=$2 AND state='submitting'", [new Date().toISOString(),id]).catch(() => {}); throw new AdminActionError(502, 'Bosta booking could not be confirmed. Check Bosta before retrying or changing this order.') }
    throw err
  } finally { if (locked) await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockKey(id)]).catch(() => {}); client.release() }
}
export async function reconcileBosta(pool, actor, id, { outcome, trackingNumber, checkedBosta }) {
  if (checkedBosta !== true || !['booked','not_booked'].includes(outcome)) throw new AdminActionError(400, 'Confirm the outcome after checking Bosta.')
  if (outcome === 'booked' && (typeof trackingNumber !== 'string' || !trackingNumber.trim() || trackingNumber.length > 120)) throw new AdminActionError(400, 'Enter the confirmed Bosta tracking number.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const locked = (await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok', [lockKey(id)])).rows[0].ok
    if (!locked) throw new AdminActionError(409, 'This booking cannot be reconciled now.')
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])).rows[0]
    const booking = (await client.query('SELECT * FROM bosta_bookings WHERE order_id=$1 FOR UPDATE', [id])).rows[0]
    if (!order || !booking) throw new AdminActionError(404, 'Booking not found.')
    if (!['submitting','needs_review'].includes(booking.state)) throw new AdminActionError(409, 'This booking cannot be reconciled now.')
    if (outcome === 'booked') { const tracking = trackingNumber.trim(); await client.query('UPDATE bosta_bookings SET state=$1,tracking_number=$2,updated_at=$3 WHERE order_id=$4', ['booked',tracking,new Date().toISOString(),id]); await client.query('UPDATE orders SET shipment=$1 WHERE id=$2', [JSON.stringify({carrier:'Bosta',trackingNumber:tracking,trackingUrl:''}),id]) }
    else await client.query('DELETE FROM bosta_bookings WHERE order_id=$1', [id])
    await audit(client,actor,'bosta.reconciled_' + outcome,id); const result = (await client.query('SELECT * FROM orders WHERE id=$1', [id])).rows[0]; await client.query('COMMIT'); return result
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
}

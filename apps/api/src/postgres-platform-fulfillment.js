import { randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'

const output = row => { if (!row) return null; let shipment=null; try { shipment=row.shipment ? JSON.parse(row.shipment) : null } catch {} return { status:row.status, carrier:shipment?.carrier || null, trackingNumber:shipment?.trackingNumber || null, trackingUrl:shipment?.trackingUrl || null, courierMode:row.booking_state ? 'live' : 'manual', courierBookingStatus:row.booking_state || null } }
export async function getPlatformFulfillment(db,orderId) {
  const row=(await db.query('SELECT f.status,o.shipment,b.state AS booking_state FROM platform_fulfillments f JOIN orders o ON o.id=f.order_id LEFT JOIN bosta_bookings b ON b.order_id=f.order_id WHERE f.order_id=$1',[orderId])).rows[0]
  return output(row)
}
export async function updatePlatformFulfillment(pool,actor,orderId,input) {
  if (!input || Object.keys(input).some(key=>!['status','checkedCarrier'].includes(key)) || input.checkedCarrier!==true || !['shipped','delivered'].includes(input.status)) throw new AdminActionError(400,'Confirm the platform shipment status after checking the carrier.')
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const order=(await client.query('SELECT id,status,shipment FROM orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0]
    const part=(await client.query('SELECT * FROM platform_fulfillments WHERE order_id=$1 FOR UPDATE',[orderId])).rows[0]
    if (!order || !part) throw new AdminActionError(404,'Platform shipment not found.')
    const booking=(await client.query('SELECT state FROM bosta_bookings WHERE order_id=$1',[orderId])).rows[0]
    if (booking && booking.state!=='booked') throw new AdminActionError(409,'Reconcile the platform courier before updating the shipment.')
    if (part.status===input.status) { const result=await getPlatformFulfillment(client,orderId); await client.query('COMMIT'); return result }
    if (!['confirmed','shipped'].includes(order.status) || !order.shipment || (part.status==='pending' && input.status!=='shipped') || (part.status==='shipped' && input.status!=='delivered') || !['pending','shipped'].includes(part.status)) throw new AdminActionError(409,'Invalid platform shipment transition.')
    const now=new Date().toISOString()
    await client.query('UPDATE platform_fulfillments SET status=$1,updated_at=$2 WHERE order_id=$3',[input.status,now,orderId])
    await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)',[randomUUID(),actor,'platform_fulfillment.verified_'+input.status,orderId,now])
    const result=await getPlatformFulfillment(client,orderId); await client.query('COMMIT'); return result
  } catch(err) { await client.query('ROLLBACK').catch(()=>{}); throw err } finally { client.release() }
}

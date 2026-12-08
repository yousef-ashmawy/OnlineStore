import { randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'

const view = row => ({ id: row.id, orderId: row.order_id, orderStatus: row.order_status, status: row.status, items: JSON.parse(row.items), carrier: row.carrier, trackingNumber: row.tracking_number, trackingUrl: row.tracking_url, createdAt: row.created_at, allocation: row.allocation_total == null ? null : { merchandisePiasters:Number(row.allocation_merchandise), deliveryPiasters:Number(row.allocation_delivery), totalPiasters:Number(row.allocation_total), reviewed:!!row.allocation_reviewed } })
async function transaction(pool, fn) { const client = await pool.connect(); try { await client.query('BEGIN'); const value = await fn(client); await client.query('COMMIT'); return value } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() } }
async function activeSeller(client, userId) { const seller = (await client.query('SELECT id FROM seller_accounts WHERE user_id=$1 AND status=$2 FOR SHARE', [userId,'active'])).rows[0]; if (!seller) throw new AdminActionError(403, 'An active seller account is required.'); return seller }

// Called only inside the order transaction after product and seller locks.
export async function createSellerFulfillments(client, orderId, lines, created) {
  const owners = (await client.query('SELECT product_id,seller_id FROM seller_products WHERE product_id=ANY($1::text[])', [lines.map(line => line.productId)])).rows
  const byProduct = new Map(owners.map(row => [row.product_id, row.seller_id])), groups = new Map()
  for (const line of lines) {
    const sellerId = byProduct.get(line.productId)
    if (!sellerId) continue
    const items = groups.get(sellerId) || []
    items.push({ productId: line.productId, name: line.name, ...(line.nameAr ? { nameAr: line.nameAr } : {}), quantity: line.quantity })
    groups.set(sellerId, items)
  }
  for (const [sellerId, items] of groups) await client.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'pending',$5,$5)", [randomUUID(),orderId,sellerId,JSON.stringify(items),created])
}

export async function listSellerFulfillments(pool, userId) {
  return transaction(pool, async client => {
    const seller = await activeSeller(client,userId)
    const rows = (await client.query("SELECT f.*,o.status AS order_status,a.merchandise_piasters AS allocation_merchandise,a.delivery_piasters AS allocation_delivery,a.total_piasters AS allocation_total,(r.order_id IS NOT NULL) AS allocation_reviewed FROM seller_fulfillments f JOIN orders o ON o.id=f.order_id LEFT JOIN paymob_attempts p ON p.order_id=o.id LEFT JOIN shipment_allocations a ON a.fulfillment_id=f.id LEFT JOIN shipment_allocation_reviews r ON r.order_id=o.id WHERE f.seller_id=$1 AND o.status<>'cancelled' AND (o.payment_method='cash_on_delivery' OR (o.payment_method='paymob' AND p.state='paid')) ORDER BY f.created_at DESC,f.id", [seller.id])).rows
    return rows.map(view)
  })
}
export async function listOrderSellerFulfillments(pool, orderId) {
  const rows = (await pool.query('SELECT f.*,o.status AS order_status FROM seller_fulfillments f JOIN orders o ON o.id=f.order_id WHERE f.order_id=$1 ORDER BY f.id', [orderId])).rows
  return rows.map(row => ({ ...view(row), sellerId: row.seller_id }))
}
export async function listCustomerSellerShipments(pool, orderId) {
  const rows = (await pool.query('SELECT f.items,f.status,f.carrier,f.tracking_number,f.tracking_url,s.id AS seller_id,s.name AS seller_name,b.state AS live_state,b.tracking_number AS live_tracking,t.tracking_number AS test_tracking FROM seller_fulfillments f JOIN seller_accounts s ON s.id=f.seller_id LEFT JOIN seller_bosta_bookings b ON b.fulfillment_id=f.id LEFT JOIN test_courier_bookings t ON t.fulfillment_id=f.id WHERE f.order_id=$1 ORDER BY f.created_at,f.id', [orderId])).rows
  return rows.map(row => { const live=['submitting','booked','needs_review'].includes(row.live_state); const simulated=!live && !!row.test_tracking && (!row.tracking_number || row.tracking_number===row.test_tracking); return { seller: { id: row.seller_id, name: row.seller_name }, status: row.status, items: JSON.parse(row.items), carrier: live && row.live_state === 'booked' ? 'Bosta' : row.carrier, trackingNumber: row.tracking_number || (live && row.live_state === 'booked' ? row.live_tracking : null), trackingUrl: row.tracking_url, courierMode: live ? 'live' : simulated ? 'test' : 'manual', courierBookingStatus: live ? row.live_state : simulated ? 'simulated' : null } })
}
export async function changeSellerFulfillment(pool, userId, id, input) {
  if (!input || Array.isArray(input) || typeof input !== 'object' || !['shipped','delivered'].includes(input.status)) throw new AdminActionError(400, 'Invalid shipment status.')
  const allowed = input.status === 'shipped' ? ['status','carrier','trackingNumber','trackingUrl'] : ['status']
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new AdminActionError(400, 'Invalid shipment fields.')
  let carrier, trackingNumber, trackingUrl
  if (input.status === 'shipped') {
    if (typeof input.carrier !== 'string' || !input.carrier.trim() || input.carrier.length > 100 || typeof input.trackingNumber !== 'string' || !input.trackingNumber.trim() || input.trackingNumber.length > 120 || typeof input.trackingUrl !== 'string' || input.trackingUrl.length > 2048) throw new AdminActionError(400, 'Enter a carrier and tracking number.')
    carrier = input.carrier.trim(); trackingNumber = input.trackingNumber.trim(); trackingUrl = input.trackingUrl.trim()
    if (trackingUrl) { try { const url = new URL(trackingUrl); if (url.protocol !== 'https:' || url.username || url.password) throw Error() } catch { throw new AdminActionError(400, 'Tracking URL must use HTTPS.') } }
  }
  return transaction(pool, async client => {
    const seller = await activeSeller(client,userId)
    const lookup = (await client.query('SELECT order_id FROM seller_fulfillments WHERE id=$1 AND seller_id=$2', [id,seller.id])).rows[0]
    if (!lookup) throw new AdminActionError(404, 'Fulfillment not found.')
    const order = (await client.query('SELECT id,status,payment_method FROM orders WHERE id=$1 FOR UPDATE', [lookup.order_id])).rows[0]
    const row = (await client.query('SELECT * FROM seller_fulfillments WHERE id=$1 AND seller_id=$2 FOR UPDATE', [id,seller.id])).rows[0]
    if (!order || !row || order.status === 'cancelled') throw new AdminActionError(409, 'This order cannot be fulfilled.')
    if ((await client.query("SELECT 1 FROM seller_bosta_bookings WHERE fulfillment_id=$1 AND state IN ('submitting','booked','needs_review')", [id])).rowCount) throw new AdminActionError(409, 'The store must verify the live courier status before changing this fulfillment.')
    if (order.payment_method === 'paymob' && !(await client.query("SELECT 1 FROM paymob_attempts WHERE order_id=$1 AND state='paid'", [order.id])).rowCount) throw new AdminActionError(409, 'Online payment is not confirmed.')
    if (!['cash_on_delivery','paymob'].includes(order.payment_method)) throw new AdminActionError(409, 'This order is not eligible for fulfillment.')
    if (row.status === input.status) {
      if (row.status === 'shipped' && (row.carrier !== carrier || row.tracking_number !== trackingNumber || row.tracking_url !== trackingUrl)) throw new AdminActionError(409, 'Shipment tracking cannot be changed here.')
      return view({ ...row, order_status: order.status })
    }
    if (!['confirmed','shipped'].includes(order.status)) throw new AdminActionError(409, 'The site must confirm the order before fulfillment.')
    if ((row.status === 'pending' && input.status !== 'shipped') || (row.status === 'shipped' && input.status !== 'delivered') || !['pending','shipped'].includes(row.status)) throw new AdminActionError(409, 'Invalid shipment transition.')
    const updated = (await client.query('UPDATE seller_fulfillments SET status=$1,carrier=COALESCE($2,carrier),tracking_number=COALESCE($3,tracking_number),tracking_url=COALESCE($4,tracking_url),updated_at=$5 WHERE id=$6 RETURNING *', [input.status,carrier ?? null,trackingNumber ?? null,trackingUrl ?? null,new Date().toISOString(),id])).rows[0]
    await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(),userId,'seller_fulfillment.' + input.status,id,new Date().toISOString()])
    return view({ ...updated, order_status: order.status })
  })
}

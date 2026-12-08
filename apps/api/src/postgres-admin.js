import { randomUUID } from 'node:crypto'
import { orderMessage } from './email-messages.js'
export class AdminActionError extends Error { constructor(status, message) { super(message); this.status = status } }
async function transact(pool, fn) { const client = await pool.connect(); try { await client.query('BEGIN'); const value = await fn(client); await client.query('COMMIT'); return value } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() } }
async function audit(client, actor, action, target, now) { await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(), actor, action, target, now]) }
async function notice(client, userId, orderId, kind, status, now) { const user = (await client.query('SELECT email,email_verified FROM users WHERE id=$1', [userId])).rows[0]; if (!user?.email_verified) return; const message = orderMessage(orderId, kind, status); await client.query('INSERT INTO notifications VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), user.email, message.subject, message.body, 'pending', 0, Date.now(), now]) }
const transitions = { pending: ['confirmed','cancelled'], confirmed: ['shipped','cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] }
export async function changeOrderStatusInTransaction(client, actor, id, status) {
  const o = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])).rows[0]
  if (!o) throw new AdminActionError(404, 'Order not found.')
  if (!transitions[o.status]?.includes(status)) throw new AdminActionError(400, 'Invalid status transition.')
  const paymob = (await client.query('SELECT state FROM paymob_attempts WHERE order_id=$1', [id])).rows[0]
  if (o.payment_method === 'paymob' && ((status === 'cancelled' && paymob) || (status !== 'cancelled' && paymob?.state !== 'paid'))) throw new AdminActionError(409, 'Reconcile the online payment before changing this order.')
  const booking = (await client.query('SELECT state FROM bosta_bookings WHERE order_id=$1', [id])).rows[0]
  if (booking && (status === 'cancelled' || booking.state !== 'booked')) throw new AdminActionError(409, 'Reconcile the Bosta booking before changing this order.')
  const fulfillments = (await client.query('SELECT status FROM seller_fulfillments WHERE order_id=$1 FOR UPDATE', [id])).rows
  const platform = (await client.query('SELECT status FROM platform_fulfillments WHERE order_id=$1 FOR UPDATE', [id])).rows[0]
  if (status === 'cancelled' && (await client.query("SELECT 1 FROM seller_bosta_bookings b JOIN seller_fulfillments f ON f.id=b.fulfillment_id WHERE f.order_id=$1 AND b.state IN ('submitting','booked','needs_review')", [id])).rowCount) throw new AdminActionError(409, 'Reconcile the live seller courier before cancellation.')
  if (status === 'cancelled' && fulfillments.some(item => item.status !== 'pending')) throw new AdminActionError(409, 'Seller shipments must be reconciled before cancellation.')
  if (status === 'cancelled' && platform && platform.status !== 'pending') throw new AdminActionError(409, 'The platform shipment must be reconciled before cancellation.')
  if (status === 'shipped' && fulfillments.some(item => !['shipped','delivered'].includes(item.status))) throw new AdminActionError(409, 'All seller shipments must be shipped before updating the order.')
  if (status === 'shipped' && platform && !['shipped','delivered'].includes(platform.status)) throw new AdminActionError(409, 'The platform shipment must be shipped before updating the order.')
  if (status === 'delivered' && fulfillments.some(item => item.status !== 'delivered')) throw new AdminActionError(409, 'All seller shipments must be delivered before updating the order.')
  if (status === 'delivered' && platform && platform.status !== 'delivered') throw new AdminActionError(409, 'The platform shipment must be delivered before updating the order.')
  if (status === 'cancelled' && o.stock_reserved) for (const item of JSON.parse(o.items).sort((a,b) => a.productId.localeCompare(b.productId))) { const result = await client.query('UPDATE products SET stock=stock+$1 WHERE id=$2', [item.quantity, item.productId]); if (!result.rowCount) throw Error('Reserved product missing') }
  const now = new Date().toISOString(); const result = (await client.query('UPDATE orders SET status=$1,stock_reserved=CASE WHEN $1=\'cancelled\' THEN 0 ELSE stock_reserved END WHERE id=$2 RETURNING *', [status,id])).rows[0]
  if (status === 'cancelled') await client.query("UPDATE seller_fulfillments SET status='cancelled',updated_at=$1 WHERE order_id=$2 AND status='pending'", [now,id])
  if (status === 'cancelled') await client.query("UPDATE platform_fulfillments SET status='cancelled',updated_at=$1 WHERE order_id=$2 AND status='pending'", [now,id])
  await audit(client, actor, 'order.' + status, id, now); await notice(client, o.user_id, id, 'order', status, now); return result
}
export async function changeOrderStatus(pool, actor, id, status) { return transact(pool, client => changeOrderStatusInTransaction(client, actor, id, status)) }

// Only called from the separately gated localhost demo endpoint. Complete all
// normal state transitions in one transaction so a failure cannot leave a
// partially simulated order. The order lock also serializes concurrent retries.
export async function simulateDemoDelivery(pool, userId, id) { return transact(pool, async client => {
  const order = (await client.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, userId])).rows[0]
  if (!order) throw new AdminActionError(404, 'Order not found.')
  if (order.payment_method !== 'cash_on_delivery' || !order.egypt_quote) throw new AdminActionError(409, 'Only Egypt cash-on-delivery demo orders can be simulated.')
  if (order.status === 'delivered') return order
  if (order.status !== 'pending') throw new AdminActionError(409, 'Only pending demo orders can be simulated.')
  if (order.shipment) throw new AdminActionError(409, 'Orders with shipment details cannot be simulated.')
  if ((await client.query('SELECT 1 FROM bosta_bookings WHERE order_id=$1', [id])).rowCount) throw new AdminActionError(409, 'Courier orders cannot be simulated.')
  let updated = order
  for (const status of ['confirmed', 'shipped', 'delivered']) updated = await changeOrderStatusInTransaction(client, userId, id, status)
  await audit(client, userId, 'demo.delivery_simulated', id, new Date().toISOString())
  return updated
}) }
async function reviewReturnInTransaction(client, actor, id, status) {
  const ret = (await client.query('SELECT * FROM return_requests WHERE id=$1 FOR UPDATE', [id])).rows[0]
  if (!ret) throw new AdminActionError(404, 'Return request not found.')
  if (ret.status !== 'requested' || !['approved','declined'].includes(status)) throw new AdminActionError(409, 'This return cannot be changed.')
  const now = new Date().toISOString(); await client.query('UPDATE return_requests SET status=$1,updated_at=$2 WHERE id=$3', [status,now,id]); await audit(client,actor,'return.'+status,ret.order_id,now); await notice(client,ret.user_id,ret.order_id,'return',status,now)
  return (await client.query('SELECT * FROM orders WHERE id=$1', [ret.order_id])).rows[0]
}
export async function reviewReturn(pool, actor, id, status) { return transact(pool, client => reviewReturnInTransaction(client, actor, id, status)) }

// Test-only approval has no refund or pickup side effect. Restrict it to a
// return on a delivery created by the explicit local simulator for this owner.
export async function simulateDemoReturnApproval(pool, userId, id) { return transact(pool, async client => {
  const order = (await client.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, userId])).rows[0]
  if (!order) throw new AdminActionError(404, 'Order not found.')
  if (order.status !== 'delivered' || order.payment_method !== 'cash_on_delivery' || !order.egypt_quote || order.shipment) throw new AdminActionError(409, 'This return cannot be simulated.')
  if (!(await client.query("SELECT 1 FROM audit_log WHERE action='demo.delivery_simulated' AND target=$1", [id])).rowCount) throw new AdminActionError(409, 'This return cannot be simulated.')
  if ((await client.query('SELECT 1 FROM bosta_bookings WHERE order_id=$1', [id])).rowCount) throw new AdminActionError(409, 'This return cannot be simulated.')
  const ret = (await client.query('SELECT * FROM return_requests WHERE order_id=$1 AND user_id=$2 FOR UPDATE', [id, userId])).rows[0]
  if (!ret) throw new AdminActionError(409, 'This return cannot be simulated.')
  if (ret.status === 'approved' && (await client.query("SELECT 1 FROM audit_log WHERE action='demo.return_approved' AND target=$1", [id])).rowCount) return order
  if (ret.status !== 'requested') throw new AdminActionError(409, 'This return cannot be simulated.')
  const updated = await reviewReturnInTransaction(client, userId, ret.id, 'approved')
  await audit(client, userId, 'demo.return_approved', id, new Date().toISOString())
  return updated
}) }
export async function saveShipment(pool, actor, id, shipment) { return transact(pool, async client => {
  const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])).rows[0]
  if (!order) throw new AdminActionError(404, 'Order not found.')
  if (['cancelled','delivered'].includes(order.status)) throw new AdminActionError(400, 'Shipment details cannot be changed for this order.')
  if ((await client.query('SELECT 1 FROM seller_fulfillments WHERE order_id=$1', [id])).rowCount) {
    const platform=(await client.query('SELECT status FROM platform_fulfillments WHERE order_id=$1 FOR UPDATE',[id])).rows[0]
    if (!platform || platform.status !== 'pending') throw new AdminActionError(409, 'Seller shipments are managed separately for this order.')
    if (!(await client.query('SELECT 1 FROM shipment_allocation_reviews WHERE order_id=$1',[id])).rowCount) throw new AdminActionError(409, 'The store must review shipment collection allocations first.')
  }
  if ((await client.query('SELECT 1 FROM bosta_bookings WHERE order_id=$1', [id])).rowCount) throw new AdminActionError(409, 'Reconcile the Bosta booking before changing shipment details.')
  const { carrier, trackingNumber, trackingUrl } = shipment || {}
  if (typeof carrier !== 'string' || !carrier.trim() || carrier.length > 100 || typeof trackingNumber !== 'string' || !trackingNumber.trim() || trackingNumber.length > 120 || typeof trackingUrl !== 'string' || trackingUrl.length > 2048) throw new AdminActionError(400, 'Enter a carrier and tracking number.')
  if (trackingUrl) { try { if (new URL(trackingUrl).protocol !== 'https:') throw Error() } catch { throw new AdminActionError(400, 'Tracking URL must use HTTPS.') } }
  const value = {carrier:carrier.trim(),trackingNumber:trackingNumber.trim(),trackingUrl}; const result = (await client.query('UPDATE orders SET shipment=$1 WHERE id=$2 RETURNING *', [JSON.stringify(value),id])).rows[0]; await audit(client,actor,'shipment.updated',id,new Date().toISOString()); return result
}) }
import { categories } from '@noor/catalog'
function validateProduct(p) {
  if (!p || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 160 || (p.nameAr != null && (typeof p.nameAr !== 'string' || p.nameAr.length > 160)) || (p.brandAr != null && (typeof p.brandAr !== 'string' || p.brandAr.length > 100)) || ['description', 'descriptionAr', 'specifications', 'specificationsAr'].some(key => p[key] != null && (typeof p[key] !== 'string' || p[key].length > 3000)) || typeof p.brand !== 'string' || !p.brand.trim() || p.brand.length > 100 || !categories.some(c => c.id === p.category && c.id !== 'all') || !Number.isSafeInteger(p.price) || p.price < 1 || p.price > 1000000 || (p.egpPrice != null && (!Number.isSafeInteger(p.egpPrice) || p.egpPrice < 1 || p.egpPrice > 1000000)) || (p.egyptVatBps != null && (!Number.isSafeInteger(p.egyptVatBps) || p.egyptVatBps < 0 || p.egyptVatBps > 10000)) || !Number.isSafeInteger(p.stock) || p.stock < 0 || p.stock > 1000000 || typeof p.active !== 'boolean' || typeof p.image !== 'string' || p.image.length > 2048) return false
  try { return new URL(p.image).protocol === 'https:' } catch { return false }
}
export async function saveProductInTransaction(client, actor, id, input, sellerId = null) {
  let old = null
  if (id) { old = (await client.query('SELECT * FROM products WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!old) throw new AdminActionError(404, 'Product not found.') }
  if (id && sellerId && !(await client.query('SELECT 1 FROM seller_products WHERE product_id=$1 AND seller_id=$2', [id, sellerId])).rowCount) throw new AdminActionError(404, 'Product not found.')
  const previous = old ? JSON.parse(old.data) : {}, merged = { ...previous, ...(old ? { stock: old.stock, active: !!old.active } : {}), ...input }
  if (!validateProduct(merged)) throw new AdminActionError(400, 'Invalid product fields.')
  const productId = id || randomUUID()
  const data = { ...previous, id: productId, name: merged.name.trim(), nameAr: (merged.nameAr || '').trim(), brand: merged.brand.trim(), brandAr: (merged.brandAr || '').trim(), description: (merged.description || '').trim(), descriptionAr: (merged.descriptionAr || '').trim(), specifications: (merged.specifications || '').trim(), specificationsAr: (merged.specificationsAr || '').trim(), category: merged.category, price: merged.price, image: merged.image, egpPrice: merged.egpPrice ?? null, egyptVatBps: merged.egyptVatBps ?? 1400 }
  if (!old) Object.assign(data, { oldPrice: null, rating: 0, reviews: 0, badge: '', color: '#eeeeea' })
  if (old) await client.query('UPDATE products SET data=$1,stock=$2,active=$3 WHERE id=$4', [JSON.stringify(data), merged.stock, Number(merged.active), productId])
  else await client.query('INSERT INTO products (id,data,stock,active) VALUES ($1,$2,$3,$4)', [productId, JSON.stringify(data), merged.stock, Number(merged.active)])
  if (!old && sellerId) await client.query('INSERT INTO seller_products (product_id,seller_id) VALUES ($1,$2)', [productId, sellerId])
  await audit(client, actor, old ? 'product.updated' : 'product.created', productId, new Date().toISOString())
  return { ...data, stock: merged.stock, active: merged.active }
}
export async function saveProduct(pool, actor, id, input) { return transact(pool, client => saveProductInTransaction(client, actor, id, input)) }

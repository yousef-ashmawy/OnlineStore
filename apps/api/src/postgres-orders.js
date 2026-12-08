import { randomUUID } from 'node:crypto'
import { orderMessage } from './email-messages.js'

export class OrderActionError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
async function withOrder(pool, userId, orderId, action) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [orderId, userId])).rows[0]
    if (!order) throw new OrderActionError(404, 'Order not found.')
    const result = await action(client, order)
    await client.query('COMMIT')
    return result
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() }
}
async function audit(client, userId, action, orderId, now) { await client.query('INSERT INTO audit_log (id,actor_id,action,target,created_at) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), userId, action, orderId, now]) }
async function notify(client, userId, orderId, kind, status, now) {
  const user = (await client.query('SELECT email,email_verified FROM users WHERE id=$1', [userId])).rows[0]
  if (!user?.email_verified) return
  const message = orderMessage(orderId, kind, status)
  await client.query('INSERT INTO notifications (id,recipient,subject,body,status,attempts,next_attempt,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), user.email, message.subject, message.body, 'pending', 0, Date.now(), now])
}
export async function cancelOrder(pool, userId, orderId) {
  return withOrder(pool, userId, orderId, async (client, order) => {
    if (order.status === 'cancelled') return order
    if (order.status !== 'pending') throw new OrderActionError(409, 'This order can no longer be cancelled online.')
    if ((await client.query('SELECT 1 FROM paymob_attempts WHERE order_id=$1', [orderId])).rowCount) throw new OrderActionError(409, 'Contact the store to reconcile your online payment before cancelling.')
    if ((await client.query("SELECT 1 FROM seller_fulfillments WHERE order_id=$1 AND status<>'pending'", [orderId])).rowCount) throw new OrderActionError(409, 'Contact the store to reconcile seller shipments before cancelling.')
    if ((await client.query("SELECT 1 FROM platform_fulfillments WHERE order_id=$1 AND status<>'pending'", [orderId])).rowCount) throw new OrderActionError(409, 'Contact the store to reconcile the platform shipment before cancelling.')
    if (order.stock_reserved) {
      // Consistent lock order avoids deadlocks for orders with overlapping items.
      for (const line of JSON.parse(order.items).sort((a, b) => a.productId.localeCompare(b.productId))) {
        const result = await client.query('UPDATE products SET stock=stock+$1 WHERE id=$2', [line.quantity, line.productId])
        if (result.rowCount !== 1) throw new Error('Reserved product missing; cancellation rolled back.')
      }
    }
    const updated = (await client.query("UPDATE orders SET status='cancelled', stock_reserved=0 WHERE id=$1 RETURNING *", [orderId])).rows[0]
    const now = new Date().toISOString()
    await client.query("UPDATE seller_fulfillments SET status='cancelled',updated_at=$1 WHERE order_id=$2 AND status='pending'", [now,orderId])
    await client.query("UPDATE platform_fulfillments SET status='cancelled',updated_at=$1 WHERE order_id=$2 AND status='pending'", [now,orderId])
    await audit(client, userId, 'order.cancelled', orderId, now)
    await notify(client, userId, orderId, 'order', 'cancelled', now)
    return updated
  })
}
export async function requestReturn(pool, userId, orderId, reason) {
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.trim().length > 1000) throw new OrderActionError(400, 'Describe the issue in 10 to 1000 characters.')
  return withOrder(pool, userId, orderId, async (client, order) => {
    if (order.status !== 'delivered') throw new OrderActionError(409, 'A return can only be requested after delivery.')
    if ((await client.query('SELECT 1 FROM return_requests WHERE order_id=$1', [orderId])).rowCount) throw new OrderActionError(409, 'A return has already been requested for this order.')
    const now = new Date().toISOString()
    await client.query('INSERT INTO return_requests (id,order_id,user_id,reason,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)', [randomUUID(), orderId, userId, reason.trim(), 'requested', now])
    // Test ledger entries never represent transfers; a later return still
    // changes their status so they cannot appear settled after a dispute.
    const held = (await client.query("UPDATE test_seller_payouts SET status='held',updated_at=$1 WHERE order_id=$2 AND status='simulated' RETURNING id", [now,orderId])).rows
    for (const entry of held) await audit(client, userId, 'test_payout.held', entry.id, now)
    const settlements = (await client.query(`
      UPDATE seller_payouts SET status=CASE WHEN status='prepared' THEN 'held' ELSE status END,
        settlement_review_required=true,updated_at=$1 WHERE order_id=$2 RETURNING id,status
    `, [now, orderId])).rows
    for (const entry of settlements) await audit(client, userId, entry.status === 'held' ? 'seller_payout.held' : 'seller_payout.return_review', entry.id, now)
    await audit(client, userId, 'return.requested', orderId, now)
    await notify(client, userId, orderId, 'return', 'requested', now)
    return order
  })
}

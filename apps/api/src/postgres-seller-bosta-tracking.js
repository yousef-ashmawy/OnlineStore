import { randomUUID } from 'node:crypto'
import { BostaTrackingError, readBostaDelivery } from './providers/bosta-tracking.js'
import { AdminActionError, changeOrderStatusInTransaction } from './postgres-admin.js'

const minute = 60000
const batchSize = 4
const interval = 5 * minute
const attentionInterval = 30 * minute
const lock = "hashtextextended('site:bosta-tracking:' || current_schema(), 0)"
const BOSTA_ACTOR = 'system:bosta-tracking'

// Only domestic SEND milestones from Bosta's documented state table advance fulfillment.
const pickedUp = new Set([21, 24, 30, 41])
const beforePickup = new Set([10, 20])
const needsAttention = new Set([46, 47, 48, 49, 60, 100, 101, 102, 103, 104, 105])
const eligible = "b.state='booked' AND b.tracking_number IS NOT NULL AND o.production_checkout IS TRUE AND o.status IN ('confirmed','shipped') AND f.status IN ('pending','shipped')"
const kinds = {
  seller: { cursor: 'seller_bosta_tracking', booking: 'seller_bosta_bookings', fulfillment: 'seller_fulfillments',
    key: 'fulfillment_id', fulfillmentKey: 'id', lockPrefix: 'seller-bosta:' },
  platform: { cursor: 'platform_bosta_tracking', booking: 'bosta_bookings', fulfillment: 'platform_fulfillments',
    key: 'order_id', fulfillmentKey: 'order_id', lockPrefix: 'bosta:' },
}

export function sellerBostaTrackingConfig(env = process.env) {
  const apiKey = env.NOOR_BOSTA_TRACKING_API_KEY?.trim()
  return env.NODE_ENV === 'production' && env.NOOR_BOSTA_TRACKING_MODE === 'live' && apiKey ? { apiKey } : null
}

function trackingView(row, trackingNumber) {
  if (!row || row.tracking_number !== trackingNumber) return null
  return {
    lastAttemptAt: row.last_attempt_at,
    lastSyncedAt: row.last_sync_at,
    nextAttemptAt: row.next_attempt_at,
    code: row.state_code,
    result: row.result,
  }
}

export async function sellerBostaTrackingForAdmin(pool, bookings) {
  const ids = bookings.map(booking => booking.fulfillmentId)
  if (!ids.length) return bookings
  const { rows } = await pool.query('SELECT * FROM seller_bosta_tracking WHERE fulfillment_id=ANY($1::text[])', [ids])
  const byId = new Map(rows.map(row => [row.fulfillment_id, row]))
  return bookings.map(booking => ({ ...booking, tracking: trackingView(byId.get(booking.fulfillmentId), booking.trackingNumber) }))
}

export async function platformBostaTrackingForAdmin(pool, orderId) {
  const { rows } = await pool.query(`
    SELECT t.* FROM platform_bosta_tracking t JOIN bosta_bookings b
      ON b.order_id=t.order_id AND b.tracking_number=t.tracking_number
    WHERE t.order_id=$1 AND b.state='booked'
  `, [orderId])
  return trackingView(rows[0], rows[0]?.tracking_number)
}

function platformShipmentMatches(serialized, trackingNumber) {
  try {
    const shipment = JSON.parse(serialized)
    return shipment?.carrier === 'Bosta' && shipment.trackingNumber === trackingNumber
  } catch { return false }
}

async function dueBookings(client, now, selected) {
  const budget = (await client.query(`
    WITH attempts AS (
      SELECT last_attempt_at,next_attempt_at,result FROM seller_bosta_tracking
      UNION ALL SELECT last_attempt_at,next_attempt_at,result FROM platform_bosta_tracking
    )
    SELECT count(*) FILTER (WHERE last_attempt_at > $1::timestamptz - interval '1 minute')::int AS used,
      max(next_attempt_at) FILTER (WHERE result IN ('rate_limited','unauthorized')) AS cooldown
    FROM attempts
    WHERE last_attempt_at > $1::timestamptz - interval '1 minute'
      OR (result IN ('rate_limited','unauthorized') AND next_attempt_at > $1)
  `, [now])).rows[0]
  if (budget.used >= batchSize || (budget.cooldown && budget.cooldown > now)) return []
  const result = await client.query(`
    WITH due AS (
      SELECT 'seller' AS kind,b.fulfillment_id AS id,b.tracking_number,f.order_id,b.updated_at,t.next_attempt_at,COALESCE(t.failures,0) AS failures
      FROM seller_bosta_bookings b
      JOIN seller_fulfillments f ON f.id=b.fulfillment_id
      JOIN orders o ON o.id=f.order_id
      LEFT JOIN seller_bosta_tracking t ON t.fulfillment_id=b.fulfillment_id AND t.tracking_number=b.tracking_number
      WHERE ${eligible}
      UNION ALL
      SELECT 'platform',b.order_id,b.tracking_number,b.order_id,b.updated_at,t.next_attempt_at,COALESCE(t.failures,0)
      FROM bosta_bookings b
      JOIN orders o ON o.id=b.order_id
      LEFT JOIN platform_fulfillments f ON f.order_id=b.order_id
      LEFT JOIN platform_bosta_tracking t ON t.order_id=b.order_id AND t.tracking_number=b.tracking_number
      WHERE b.state='booked' AND b.tracking_number IS NOT NULL AND o.production_checkout IS TRUE
        AND o.status IN ('confirmed','shipped') AND o.shipment IS NOT NULL
        AND (f.status IN ('pending','shipped') OR (f.order_id IS NULL AND o.payment_method='cash_on_delivery'
          AND NOT EXISTS (SELECT 1 FROM seller_fulfillments seller WHERE seller.order_id=o.id)))
    )
    SELECT * FROM due
    WHERE (next_attempt_at IS NULL OR next_attempt_at <= $1)
      AND ($2::text IS NULL OR kind=$2 AND id=$3)
    ORDER BY COALESCE(next_attempt_at,'-infinity'::timestamptz),updated_at,kind,id
    LIMIT $4
  `, [now, selected?.kind ?? null, selected?.id ?? null, batchSize - budget.used])
  return result.rows
}

async function claimAttempt(client, booking, now) {
  const { cursor, key } = kinds[booking.kind]
  const next = new Date(now.getTime() + minute)
  await client.query(`
    INSERT INTO ${cursor} (${key},tracking_number,last_attempt_at,next_attempt_at,result)
    VALUES ($1,$2,$3,$4,'checking')
    ON CONFLICT (${key}) DO UPDATE SET
      last_attempt_at=EXCLUDED.last_attempt_at,next_attempt_at=EXCLUDED.next_attempt_at,result='checking',
      failures=CASE WHEN ${cursor}.tracking_number=EXCLUDED.tracking_number THEN ${cursor}.failures ELSE 0 END,
      last_sync_at=CASE WHEN ${cursor}.tracking_number=EXCLUDED.tracking_number THEN ${cursor}.last_sync_at END,
      provider_updated_at=CASE WHEN ${cursor}.tracking_number=EXCLUDED.tracking_number THEN ${cursor}.provider_updated_at END,
      state_code=CASE WHEN ${cursor}.tracking_number=EXCLUDED.tracking_number THEN ${cursor}.state_code END,
      tracking_number=EXCLUDED.tracking_number
  `, [booking.id, booking.tracking_number, now, next])
}

async function saveFailure(client, booking, now, result, retryAfterMs = 0) {
  const { cursor, key } = kinds[booking.kind]
  const failures = Math.min(booking.failures + 1, 12)
  const minimum = result === 'rate_limited' || result === 'unauthorized' ? 15 * minute : minute
  const retryMs = Math.max(minimum, retryAfterMs, Math.min(2 ** failures * minute, 60 * minute))
  await client.query(`
    UPDATE ${cursor} SET result=$3,failures=$4,next_attempt_at=$5
    WHERE ${key}=$1 AND tracking_number=$2
  `, [booking.id, booking.tracking_number, result, failures, new Date(now.getTime() + retryMs)])
}

async function advanceMarketplaceOrder(client, order) {
  const { rows } = await client.query(`
    SELECT f.status,b.state AS book_state,t.state_code
    FROM shipment_allocations a JOIN shipment_allocation_reviews r ON r.order_id=a.order_id
    JOIN seller_fulfillments f ON f.id=a.fulfillment_id AND f.order_id=a.order_id AND f.seller_id=a.seller_id
    LEFT JOIN seller_bosta_bookings b ON b.fulfillment_id=f.id
    LEFT JOIN seller_bosta_tracking t ON t.fulfillment_id=f.id AND t.tracking_number=b.tracking_number
    WHERE a.order_id=$1
    UNION ALL
    SELECT f.status,b.state AS book_state,t.state_code
    FROM shipment_allocations a JOIN shipment_allocation_reviews r ON r.order_id=a.order_id
    JOIN platform_fulfillments f ON f.order_id=a.order_id
    LEFT JOIN bosta_bookings b ON b.order_id=f.order_id
    LEFT JOIN platform_bosta_tracking t ON t.order_id=f.order_id AND t.tracking_number=b.tracking_number
    WHERE a.order_id=$1 AND a.seller_id IS NULL
  `, [order.id])
  const everyLegVerified = rows.every(row => row.book_state === 'booked' &&
    ((row.status === 'delivered' && row.state_code === 45) || (row.status === 'shipped' && pickedUp.has(row.state_code))))
  if (!rows.length || !everyLegVerified) return
  const { rows: [total] } = await client.query(`
    SELECT (SELECT count(*) FROM seller_fulfillments WHERE order_id=$1)::int +
           (SELECT count(*) FROM platform_fulfillments WHERE order_id=$1)::int AS count
  `, [order.id])
  if (rows.length !== total.count) return

  // Use the ordinary order transition and notification path. Invalid aggregate
  // transitions leave the verified individual leg recorded for Site Admin.
  await client.query('SAVEPOINT bosta_aggregate')
  try {
    if (order.status === 'confirmed') await changeOrderStatusInTransaction(client, BOSTA_ACTOR, order.id, 'shipped')
    if (rows.every(row => row.status === 'delivered')) await changeOrderStatusInTransaction(client, BOSTA_ACTOR, order.id, 'delivered')
  } catch (error) {
    if (!(error instanceof AdminActionError) || ![400, 409].includes(error.status)) throw error
    await client.query('ROLLBACK TO SAVEPOINT bosta_aggregate')
  }
  await client.query('RELEASE SAVEPOINT bosta_aggregate')
}

async function storeObservation(client, booking, observation, now) {
  if (!Number.isSafeInteger(observation?.code) || !Number.isFinite(observation.updatedAt)) return 'unverified'
  const part = kinds[booking.kind]
  await client.query('BEGIN')
  try {
    // Share the per-booking lock with booking/reconciliation and the verified manual fallback.
    const locked = await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',
      [part.lockPrefix + booking.id])
    if (!locked.rows[0].ok) {
      await client.query('ROLLBACK')
      return 'unavailable'
    }
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [booking.order_id])).rows[0]
    const fulfillment = (await client.query(`SELECT * FROM ${part.fulfillment} WHERE ${part.fulfillmentKey}=$1 AND order_id=$2 FOR UPDATE`,
      [booking.id, booking.order_id])).rows[0]
    const current = (await client.query(`SELECT * FROM ${part.booking} WHERE ${part.key}=$1 FOR UPDATE`, [booking.id])).rows[0]
    const cursor = (await client.query(`SELECT * FROM ${part.cursor} WHERE ${part.key}=$1 FOR UPDATE`, [booking.id])).rows[0]
    const unique = (await client.query(`
      SELECT count(*)::int AS count FROM (
        SELECT tracking_number FROM seller_bosta_bookings WHERE state='booked' AND tracking_number=$1
        UNION ALL SELECT tracking_number FROM bosta_bookings WHERE state='booked' AND tracking_number=$1
      ) AS matches
    `, [booking.tracking_number])).rows[0]
    const standalone = booking.kind === 'platform' && !fulfillment && order?.payment_method === 'cash_on_delivery' &&
      !(await client.query('SELECT 1 FROM seller_fulfillments WHERE order_id=$1 LIMIT 1', [booking.order_id])).rowCount
    const partStatus = fulfillment?.status ?? (standalone && order.status === 'confirmed' ? 'pending' : order?.status)
    if (!order?.production_checkout || !['confirmed', 'shipped'].includes(order.status) || (!fulfillment && !standalone) ||
        current?.state !== 'booked' || current.tracking_number !== booking.tracking_number || unique.count !== 1 ||
        cursor?.tracking_number !== booking.tracking_number ||
        (booking.kind === 'platform' && !platformShipmentMatches(order.shipment, booking.tracking_number))) {
      await client.query('ROLLBACK')
      return 'unverified'
    }

    const previous = cursor.provider_updated_at?.getTime()
    const stale = previous !== undefined && (observation.updatedAt < previous ||
      (observation.updatedAt === previous && cursor.state_code !== observation.code))
    if (stale) {
      await client.query(`UPDATE ${part.cursor} SET result='stale',next_attempt_at=$2 WHERE ${part.key}=$1`,
        [booking.id, new Date(now.getTime() + interval)])
      await client.query('COMMIT')
      return null
    }
    const code = observation.code
    const milestone = code === 45 ? 'delivered' : pickedUp.has(code) ? 'shipped' : null
    const shouldAdvance = milestone === 'delivered' ? ['pending', 'shipped'].includes(partStatus)
      : milestone === 'shipped' && partStatus === 'pending'
    if (shouldAdvance) {
      const timestamp = now.toISOString()
      if (standalone) {
        if (order.status === 'confirmed') await changeOrderStatusInTransaction(client, BOSTA_ACTOR, booking.id, 'shipped')
        if (milestone === 'delivered') await changeOrderStatusInTransaction(client, BOSTA_ACTOR, booking.id, 'delivered')
      } else if (booking.kind === 'seller') await client.query("UPDATE seller_fulfillments SET status=$2,carrier='Bosta',tracking_number=$3,tracking_url='',updated_at=$4 WHERE id=$1",
        [booking.id, milestone, booking.tracking_number, timestamp])
      else await client.query('UPDATE platform_fulfillments SET status=$2,updated_at=$3 WHERE order_id=$1',
        [booking.id, milestone, timestamp])
      await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)',
        [randomUUID(), BOSTA_ACTOR, booking.kind + '_bosta.tracked_' + milestone, booking.id, timestamp])
    }
    const result = milestone || beforePickup.has(code) ? 'checked' : needsAttention.has(code) ? 'attention' : 'unknown_state'
    await client.query(`
      UPDATE ${part.cursor} SET last_sync_at=$2,provider_updated_at=$3,state_code=$4,
        result=$5,failures=0,next_attempt_at=$6 WHERE ${part.key}=$1
    `, [booking.id, now, new Date(observation.updatedAt), code, result, new Date(now.getTime() + (result === 'checked' ? interval : attentionInterval))])
    if (shouldAdvance && !standalone) await advanceMarketplaceOrder(client, order)
    await client.query('COMMIT')
    return null
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

export async function syncBostaTracking(pool, config, { selected = null, readDelivery = readBostaDelivery, clock = Date.now } = {}) {
  if (!config) return { outcome: 'disabled', attempted: 0 }
  const client = await pool.connect()
  let locked = false, unlockFailed = false
  try {
    locked = (await client.query('SELECT pg_try_advisory_lock(' + lock + ') AS ok')).rows[0].ok
    if (!locked) return { outcome: 'deferred', attempted: 0 }
    const bookings = await dueBookings(client, new Date(clock()), selected)
    let attempted = 0
    for (const booking of bookings) {
      const now = new Date(clock())
      await claimAttempt(client, booking, now)
      attempted++
      let observation
      try {
        observation = await readDelivery({ apiKey: config.apiKey, trackingNumber: booking.tracking_number,
          businessReference: booking.id, now: now.getTime() })
      } catch (error) {
        const result = error instanceof BostaTrackingError ? error.outcome : 'unavailable'
        await saveFailure(client, booking, now, result, error instanceof BostaTrackingError ? error.retryAfterMs : 0)
        if (result === 'rate_limited' || result === 'unauthorized') break
        continue
      }
      const failure = await storeObservation(client, booking, observation, new Date(clock()))
      if (failure) await saveFailure(client, booking, now, failure)
    }
    return { outcome: attempted ? 'synced' : 'deferred', attempted }
  } finally {
    if (locked) try { await client.query('SELECT pg_advisory_unlock(' + lock + ')') } catch { unlockFailed = true }
    client.release(unlockFailed)
  }
}

export function startBostaTracking(pool, config) {
  if (!config) return
  let active = false
  const run = async () => {
    if (active) return
    active = true
    try { await syncBostaTracking(pool, config) }
    catch { console.error('Bosta tracking sync failed. Check database connectivity and tracking configuration.') }
    finally { active = false }
  }
  setInterval(run, minute).unref()
  void run()
}

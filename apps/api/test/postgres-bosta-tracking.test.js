import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { BostaTrackingError, readBostaDelivery } from '../src/providers/bosta-tracking.js'
import { platformBostaTrackingForAdmin, sellerBostaTrackingConfig, sellerBostaTrackingForAdmin, syncBostaTracking } from '../src/postgres-seller-bosta-tracking.js'

const now = Date.parse('2026-12-01T10:00:00Z')
const minute = 60000
const config = { apiKey: 'example-read-only-key' }
const timestamp = new Date(now).toISOString()
const response = (data, options) => new Response(JSON.stringify(data), options)
const record = (fulfillmentId, trackingNumber, code, updatedAt) => ({
  success: true,
  data: { businessReference: fulfillmentId, trackingNumber, type: { code: 10 },
    state: { code }, updatedAt: new Date(updatedAt).toISOString(), receiver: { name: 'PRIVATE' } },
})

test('tracking is production-only and verifies both documented Bosta business response identifiers', async () => {
  const env = { NODE_ENV: 'production', NOOR_BOSTA_TRACKING_MODE: 'live', NOOR_BOSTA_TRACKING_API_KEY: config.apiKey }
  assert.deepEqual(sellerBostaTrackingConfig(env), config)
  assert.equal(sellerBostaTrackingConfig({ ...env, NODE_ENV: 'development' }), null)
  assert.equal(sellerBostaTrackingConfig({ ...env, NOOR_BOSTA_TRACKING_MODE: '' }), null)
  assert.equal(sellerBostaTrackingConfig({ ...env, NOOR_BOSTA_TRACKING_API_KEY: '' }), null)
  const valid = record('f1', 'TRACK-1', 21, now)
  const input = { ...config, businessReference: 'f1', trackingNumber: 'TRACK-1', now }
  const result = await readBostaDelivery({ ...input, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://app.bosta.co/api/v2/deliveries/business/TRACK-1')
    assert.equal(options.headers.Authorization, config.apiKey)
    assert.equal(options.redirect, 'error')
    return response(valid)
  } })
  assert.deepEqual(result, { code: 21, updatedAt: now })
  for (const payload of [
    { ...valid, success: false },
    { ...valid, data: { ...valid.data, businessReference: 'wrong' } },
    { ...valid, data: { ...valid.data, trackingNumber: 'wrong' } },
    { ...valid, data: { ...valid.data, type: { code: 25 } } },
    { ...valid, data: { ...valid.data, updatedAt: 'invalid' } },
    { ...valid, data: { ...valid.data, extra: '#'.repeat(256 * 1024) } },
  ]) await assert.rejects(readBostaDelivery({ ...input, fetchImpl: async () => response(payload) }), { outcome: 'unverified' })
  await assert.rejects(readBostaDelivery({
    ...input, fetchImpl: async () => response({}, { status: 429, headers: { 'Retry-After': '1200' } }),
  }), { outcome: 'rate_limited', retryAfterMs: 1200000 })
})

const url = process.env.NOOR_TEST_POSTGRES_URL
async function fixture(t, counts = 1) {
  const schema = 'trackingqa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  await pool.query("INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ('seller','seller@example.test','Seller','hash','customer',$1)", [timestamp])
  await pool.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ('s1','seller','One','active',$1,$1)", [timestamp])
  for (let n = 1; n <= counts; n++) {
    await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,production_checkout) VALUES ($1,'token',$1,'{}','[]',1,'confirmed',$2,true)", ['o' + n, timestamp])
    await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ($1,$2,'s1','[]','pending',$3,$3)", ['f' + n, 'o' + n, timestamp])
    await pool.query("INSERT INTO seller_bosta_bookings VALUES ($1,'booked',$2,$3,$3)", ['f' + n, 'TRACK-' + n, timestamp])
  }
  return pool
}

test('authoritative requests advance seller fulfillment monotonically and ignore stale or exception updates', { skip: !url }, async t => {
  const pool = await fixture(t)
  let time = now, observedAt = now, code = 10, calls = 0
  const readDelivery = input => readBostaDelivery({
    ...input,
    fetchImpl: async () => { calls++; return response(record(input.businessReference, input.trackingNumber, code, observedAt)) },
  })
  const sync = () => syncBostaTracking(pool, config, { readDelivery, clock: () => time })
  const shipmentState = async () => (await pool.query("SELECT status FROM seller_fulfillments WHERE id='f1'")).rows[0].status
  await sync()
  assert.equal(await shipmentState(), 'pending')
  assert.deepEqual(await sync(), { outcome: 'deferred', attempted: 0 })
  time += 5 * minute; observedAt = time; code = 21
  await sync()
  assert.equal(await shipmentState(), 'shipped')
  time += 5 * minute; observedAt -= minute; code = 45
  await sync()
  assert.equal(await shipmentState(), 'shipped')
  assert.equal((await sellerBostaTrackingForAdmin(pool, [{ fulfillmentId: 'f1', trackingNumber: 'TRACK-1' }]))[0].tracking.result, 'stale')
  time += 5 * minute; observedAt = time; code = 47
  await sync()
  assert.equal(await shipmentState(), 'shipped')
  time += 30 * minute; observedAt = time; code = 45
  await sync()
  assert.equal(await shipmentState(), 'delivered')
  assert.equal((await pool.query("SELECT status FROM orders WHERE id='o1'")).rows[0].status, 'confirmed')
  const codes = await sellerBostaTrackingForAdmin(pool, [{ fulfillmentId: 'f1', trackingNumber: 'TRACK-1' }])
  assert.equal(codes[0].tracking.code, 45)
  assert.doesNotMatch(JSON.stringify(codes), /PRIVATE|example-read-only-key/)
  time += 5 * minute
  assert.equal((await sync()).attempted, 0)
  assert.equal(calls, 5)
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM audit_log WHERE actor_id='system:bosta-tracking'")).rows[0].count, 2)
})

test('manual and scheduled checks share a global bound and a persistent provider cooldown', { skip: !url }, async t => {
  const pool = await fixture(t, 6)
  await addPlatform(pool, 'o1', 'PLATFORM-1')
  let time = now, calls = 0, rateLimit = true
  const readDelivery = async () => {
    calls++
    if (rateLimit) throw new BostaTrackingError('rate_limited', 20 * minute)
    return { code: 10, updatedAt: time }
  }
  const sync = selected => syncBostaTracking(pool, config, { selected, readDelivery, clock: () => time })
  assert.equal((await sync({ kind: 'platform', id: 'o1' })).attempted, 1)
  assert.equal((await sync({ kind: 'seller', id: 'f4' })).attempted, 0)
  time += 19 * minute
  assert.equal((await sync()).attempted, 0)
  rateLimit = false
  time += 2 * minute
  assert.equal((await sync({ kind: 'platform', id: 'o1' })).attempted, 1)
  const concurrent = await Promise.all([sync(), sync({ kind: 'seller', id: 'f5' })])
  const attempted = concurrent.reduce((sum, result) => sum + result.attempted, 0)
  assert.ok(attempted > 0 && attempted <= 3)
  assert.equal((await sync()).attempted, 3 - attempted)
  assert.equal((await sync()).attempted, 0)
  assert.equal(calls, 5)
})

async function addPlatform(pool, orderId, trackingNumber, split = true) {
  if (split) await pool.query("INSERT INTO platform_fulfillments (order_id,status,created_at,updated_at) VALUES ($1,'pending',$2,$2)", [orderId, timestamp])
  await pool.query("INSERT INTO bosta_bookings VALUES ($1,'booked',$2,$3,$3)", [orderId, trackingNumber, timestamp])
  await pool.query('UPDATE orders SET shipment=$2 WHERE id=$1', [orderId, JSON.stringify({ carrier: 'Bosta', trackingNumber, trackingUrl: '' })])
}

test('one verified lookup advances a mixed platform leg or a fully platform-owned order as appropriate', { skip: !url }, async t => {
  const pool = await fixture(t)
  await addPlatform(pool, 'o1', 'PLATFORM-1')
  await pool.query("UPDATE users SET email_verified=1 WHERE id='seller'")
  await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,production_checkout,user_id) VALUES ('standalone','token','standalone','{}','[]',1,'confirmed',$1,true,'seller')", [timestamp])
  await addPlatform(pool, 'standalone', 'PLATFORM-2', false)
  const readDelivery = input => readBostaDelivery({
    ...input, fetchImpl: async () => response(record(input.businessReference, input.trackingNumber, 45, now)),
  })
  for (const id of ['o1', 'standalone']) {
    assert.equal((await syncBostaTracking(pool, config, { selected: { kind: 'platform', id }, readDelivery, clock: () => now })).attempted, 1)
    assert.equal((await platformBostaTrackingForAdmin(pool, id)).code, 45)
  }
  assert.equal((await pool.query("SELECT status FROM platform_fulfillments WHERE order_id='o1'")).rows[0].status, 'delivered')
  assert.equal((await pool.query("SELECT status FROM seller_fulfillments WHERE order_id='o1'")).rows[0].status, 'pending')
  assert.deepEqual((await pool.query('SELECT id,status FROM orders ORDER BY id')).rows, [
    { id: 'o1', status: 'confirmed' }, { id: 'standalone', status: 'delivered' },
  ])
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM notifications WHERE recipient='seller@example.test'")).rows[0].count, 2)
})

test('reviewed marketplace orders advance only after every shipment has a matching carrier milestone', { skip: !url }, async t => {
  const pool = await fixture(t)
  await addPlatform(pool, 'o1', 'PLATFORM-1')
  await pool.query("UPDATE users SET email_verified=1 WHERE id='seller'")
  await pool.query("UPDATE orders SET user_id='seller',egypt_quote=$1 WHERE id='o1'", [JSON.stringify({ currency: 'EGP', totalPiasters: 250 })])
  await pool.query("INSERT INTO shipment_allocations VALUES ('a1','o1','s1','f1',100,20,120,$1),('a2','o1',NULL,NULL,100,30,130,$1)", [timestamp])
  await pool.query("INSERT INTO shipment_allocation_reviews VALUES ('o1','seller',250,'platform_collects_per_shipment',$1)", [timestamp])
  let time = now, code = 45
  const readDelivery = input => readBostaDelivery({
    ...input, fetchImpl: async () => response(record(input.businessReference, input.trackingNumber, code, time)),
  })
  const sync = (kind, id) => syncBostaTracking(pool, config, { selected: { kind, id }, readDelivery, clock: () => time })
  const overall = async () => (await pool.query("SELECT status FROM orders WHERE id='o1'")).rows[0].status
  await sync('seller', 'f1')
  assert.equal(await overall(), 'confirmed')
  code = 21
  await sync('platform', 'o1')
  assert.equal(await overall(), 'shipped')
  time += 5 * minute; code = 45
  await sync('platform', 'o1')
  assert.equal(await overall(), 'delivered')
  assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM notifications WHERE recipient='seller@example.test'")).rows[0].count, 2)
})

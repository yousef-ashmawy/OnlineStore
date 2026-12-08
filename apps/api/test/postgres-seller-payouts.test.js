import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { listSellerPayouts, payoutSettingsForAdmin, prepareSellerPayout, reconcileSellerPayout, sellerPayoutSettings, sendSellerPayout } from '../src/postgres-seller-payouts.js'
import { requestReturn } from '../src/postgres-orders.js'

const sellerId = randomUUID()
const env = {
  NODE_ENV: 'production', NOOR_SELLER_PAYOUT_MODE: 'live',
  NOOR_PAYMOB_PAYOUT_CLIENT_ID: 'fixture-id', NOOR_PAYMOB_PAYOUT_CLIENT_SECRET: 'fixture-secret',
  NOOR_PAYMOB_PAYOUT_USERNAME: 'fixture-name', NOOR_PAYMOB_PAYOUT_PASSWORD: 'fixture-password',
  NOOR_PAYMOB_PAYOUT_WALLETS: JSON.stringify({ [sellerId]: { name: 'Seller Recipient', phone: '01012345678' } }),
}

test('live payout credentials and wallet details stay private, and test mode cannot send', () => {
  const settings = sellerPayoutSettings(env)
  assert.equal(settings.mode, 'live')
  assert.deepEqual(payoutSettingsForAdmin(settings), { mode: 'live', configured: true, canReconcile: true, holdDays: 30 })
  assert.equal(sellerPayoutSettings({ ...env, NODE_ENV: 'development' }).mode, 'disabled')
  assert.equal(sellerPayoutSettings({ ...env, NOOR_SELLER_PAYOUT_MODE: 'test' }).mode, 'disabled')
  assert.equal(sellerPayoutSettings({ ...env, NOOR_PAYMOB_PAYOUT_WALLETS: '{invalid' }).mode, 'disabled')
  assert.equal(sellerPayoutSettings({ ...env, NOOR_SELLER_PAYOUT_HOLD_DAYS: '0' }).mode, 'disabled')
  assert.equal(sellerPayoutSettings({ ...env, NOOR_SELLER_PAYOUT_MODE: 'disabled' }).canReconcile, true)
})

const connectionString = process.env.NOOR_TEST_POSTGRES_URL
test('production settlement reviews exact captured value and never retries an uncertain send', { skip: !connectionString }, async t => {
  const schema = 'qa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString })
  await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  for (const id of ['buyer', 'seller', 'other']) await pool.query(
    "INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$1,'hash','customer','2026-01-01')", [id, id + '@example.test'])
  await pool.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ($1,'seller','Seller','active','2026-01-01','2026-01-01')", [sellerId])
  const acquired = JSON.stringify([{ productId: 'p', unitPrice: 100, quantity: 1 }, { productId: 'platform', unitPrice: 400, quantity: 1 }])
  async function seed({ production = true, paymentMethod = 'cash_on_delivery', daysAgo = 31 } = {}) {
    const orderId = randomUUID(), fulfillmentId = randomUUID()
    const deliveredAt = new Date(Date.now() - daysAgo * 86400000).toISOString()
    await pool.query(`
      INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,egypt_quote,payment_method,production_checkout)
      VALUES ($1,'token',$1,'{}',$2,500,'delivered',$3,'buyer',$4,$5,$6)
    `, [orderId, acquired, deliveredAt, JSON.stringify({ currency: 'EGP', totalPiasters: 55000 }), paymentMethod, production])
    await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'delivered',$5,$5)",
      [fulfillmentId, orderId, sellerId, JSON.stringify([{ productId: 'p', quantity: 1 }]), deliveredAt])
    await pool.query("INSERT INTO audit_log VALUES ($1,'admin','order.delivered',$2,$3)", [randomUUID(), orderId, deliveredAt])
    return { orderId, fulfillmentId, amountPiasters: 8950, collectionReference: 'COLLECTED/2026-001' }
  }
  const settings = sellerPayoutSettings(env)
  const candidate = await seed()
  const prepare = ({ orderId, ...body }, config = settings) => prepareSellerPayout(pool, 'admin', body, config)
  await assert.rejects(prepare(candidate, sellerPayoutSettings({ ...env, NODE_ENV: 'development' })), { status: 409 })
  await assert.rejects(prepare(await seed({ production: false })), { status: 409 })
  await assert.rejects(prepare(await seed({ paymentMethod: 'paymob' })), { status: 409 })
  await assert.rejects(prepare(await seed({ daysAgo: 0 })), { status: 409 })
  await assert.rejects(prepare({ ...candidate, amountPiasters: 10001 }), { status: 409 })
  const original = await prepare(candidate)
  const changed = await prepare({ ...candidate, collectionReference: 'COLLECTED/2026-002' })
  assert.equal(original.id, changed.id)
  assert.notEqual(original.revision, changed.revision)
  assert.deepEqual(await listSellerPayouts(pool, 'other'), [])
  const sellerSide = (await listSellerPayouts(pool, 'seller'))[0]
  assert.equal(sellerSide.amountPiasters, 8950)
  assert.ok(!JSON.stringify(sellerSide).includes('COLLECTED'))
  assert.ok(!Object.hasOwn(sellerSide, 'revision'))

  let sends = 0
  const providerReference = randomUUID()
  const provider = {
    send: async payment => { sends++; assert.equal(payment.reference, changed.id); assert.equal(payment.amountPiasters, 8950); throw Error('timeout after sending') },
    inquire: async payment => { assert.equal(payment.reference, changed.id); return { status: 'succeeded', providerReference } },
  }
  const confirm = { confirmed: true, amountPiasters: changed.amountPiasters, revision: changed.revision }
  const send = data => sendSellerPayout(pool, 'admin', changed.id, data, settings, provider)
  await assert.rejects(send({ ...confirm, revision: original.revision }), { status: 409 })
  assert.equal(sends, 0)
  await Promise.all([send(confirm), send(confirm), send(confirm)])
  assert.equal(sends, 1)
  assert.equal((await send(confirm)).status, 'review')
  assert.equal((await reconcileSellerPayout(pool, 'admin', changed.id, settings, provider)).status, 'succeeded')
  await requestReturn(pool, 'buyer', candidate.orderId, 'Test customer request for review')
  const settled = (await listSellerPayouts(pool)).find(payout => payout.id === changed.id)
  assert.equal(settled.status, 'succeeded')
  assert.equal(settled.settlementReviewRequired, true)

  const unsentCandidate = await seed()
  const unsent = await prepare(unsentCandidate)
  await requestReturn(pool, 'buyer', unsentCandidate.orderId, 'This return was filed before payout')
  const held = await sendSellerPayout(pool, 'admin', unsent.id, { confirmed: true, amountPiasters: unsent.amountPiasters, revision: unsent.revision }, settings, provider)
  assert.equal(held.status, 'held')
  assert.equal(sends, 1)
})

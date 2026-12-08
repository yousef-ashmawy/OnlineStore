import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { getDeliveryRate, saveDeliveryRate } from '../src/postgres-delivery-rates.js'
import { priceEgyptCart, readEgyptCart } from '../src/egypt-cart.js'
import { createEgyptOrder, CheckoutConflict } from '../src/postgres-checkout.js'

const connectionString = process.env.NOOR_TEST_POSTGRES_URL

test('seller delivery fees are scoped, charged once per shipment and locked into new checkouts', { skip: !connectionString }, async t => {
  const schema = 'qa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString })
  await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)

  for (const id of ['buyer', 'seller-one', 'seller-two']) {
    await pool.query('INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$1,$3,$4,$5)',
      [id, `${id}@example.test`, 'hash', 'customer', '2026-01-01'])
  }
  await pool.query(`
    INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at)
    VALUES ('one','seller-one','First seller','active','2026-01-01','2026-01-01'),
           ('two','seller-two','Second seller','active','2026-01-01','2026-01-01')
  `)
  for (const [id, seller] of [['site', null], ['a', 'one'], ['b', 'one'], ['c', 'two']]) {
    await pool.query('INSERT INTO products VALUES ($1,$2,5,1)', [id, JSON.stringify({ id, name: id, egpPrice: 100 })])
    if (seller) await pool.query('INSERT INTO seller_products (product_id,seller_id) VALUES ($1,$2)', [id, seller])
  }

  assert.deepEqual(await getDeliveryRate(pool, 'seller-one', 50), { feeEgp: null, defaultFeeEgp: 50 })
  await assert.rejects(saveDeliveryRate(pool, 'buyer', { feeEgp: 10 }, 50), { status: 403 })
  for (const input of [{ feeEgp: -1 }, { feeEgp: 1.5 }, { feeEgp: 1000001 }, { feeEgp: 1, sellerId: 'two' }]) {
    await assert.rejects(saveDeliveryRate(pool, 'seller-one', input, 50), { status: 400 })
  }
  await saveDeliveryRate(pool, 'seller-one', { feeEgp: 35 }, 50)
  await saveDeliveryRate(pool, 'seller-two', { feeEgp: 0 }, 50)
  assert.equal((await getDeliveryRate(pool, 'seller-one', 50)).feeEgp, 35)

  const items = ['site', 'a', 'b', 'c'].map(productId => ({ productId, quantity: 1 }))
  const config = { feeEgp: 50, deliveryVatBps: 1400, paymentMethods: ['cash_on_delivery'] }
  const quote = async () => priceEgyptCart(items, await readEgyptCart(pool, items.map(item => item.productId)), config)
  const original = await quote()
  assert.deepEqual(original.deliveryBreakdown, [
    { seller: null, feePiasters: 5000 },
    { seller: { id: 'one', name: 'First seller' }, feePiasters: 3500 },
    { seller: { id: 'two', name: 'Second seller' }, feePiasters: 0 },
  ])
  assert.equal(original.totalPiasters, 48500)

  const customer = { name: 'Buyer', email: 'buyer@example.test', phone: '01012345678', address: 'Synthetic address' }
  const checkout = { userId: 'buyer', idempotencyKey: 'delivery-rates', customer, items, ...config }
  await saveDeliveryRate(pool, 'seller-two', { feeEgp: null }, 50)
  await assert.rejects(createEgyptOrder(pool, { ...checkout, expectedQuote: original }), CheckoutConflict)
  assert.equal((await pool.query("SELECT stock FROM products WHERE id='c'")).rows[0].stock, 5)
  const current = await quote()
  assert.equal(current.totalPiasters, 53500)
  const saved = await createEgyptOrder(pool, { ...checkout, expectedQuote: current })
  await saveDeliveryRate(pool, 'seller-one', { feeEgp: 90 }, 50)
  const replay = await createEgyptOrder(pool, { ...checkout, expectedQuote: current })
  assert.equal(replay.order.id, saved.order.id)
  assert.equal(replay.created, false)
  assert.deepEqual(JSON.parse(replay.order.egypt_quote).deliveryBreakdown, current.deliveryBreakdown)
  await pool.query("UPDATE seller_accounts SET status='suspended' WHERE id='one'")
  await assert.rejects(getDeliveryRate(pool, 'seller-one', 50), { status: 403 })
})

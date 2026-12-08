import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { testServiceSettings, calculateTestPayoutEligibility, bookTestCourier, listTestBookings, getTestPayoutEligibility, listTestPayouts, recordTestPayout } from '../src/postgres-seller-test-services.js'
import { requestReturn } from '../src/postgres-orders.js'
import { listCustomerSellerShipments } from '../src/postgres-seller-fulfillment.js'

test('test services require explicit local preview and validate the hold override', () => {
  const enabled = {NODE_ENV:'development',NOOR_POSTGRES_PREVIEW:'true',NOOR_HOST:'127.0.0.1',NOOR_TEST_COURIER_ENABLED:'true',NOOR_TEST_PAYOUTS_ENABLED:'true'}
  assert.deepEqual(testServiceSettings(enabled),{courierEnabled:true,payoutsEnabled:true,holdDays:30})
  assert.equal(testServiceSettings({...enabled,NOOR_TEST_PAYOUT_HOLD_DAYS:'0'}).holdDays,0)
  assert.equal(testServiceSettings({...enabled,NOOR_TEST_PAYOUT_HOLD_DAYS:'-1'}).holdDays,30)
  assert.equal(testServiceSettings({...enabled,NODE_ENV:'production',NOOR_TEST_PAYOUT_HOLD_DAYS:'0'}).payoutsEnabled,false)
  assert.equal(testServiceSettings({...enabled,NOOR_HOST:'0.0.0.0'}).courierEnabled,false)
})

test('online test payout requires confirmed payment, delivery and valid seller snapshots', () => {
  const row={seller_status:'active',egypt_quote:JSON.stringify({currency:'EGP',totalPiasters:2000}),order_status:'delivered',fulfillment_status:'delivered',payment_method:'paymob',payment_status:'paid',has_return:false,delivered_at:'2026-01-01T00:00:00.000Z',fulfillment_items:JSON.stringify([{productId:'one',quantity:2}]),order_items:JSON.stringify([{productId:'one',quantity:2,unitPrice:5}])}
  const now=Date.parse('2026-02-01T00:00:00.000Z')
  assert.equal(calculateTestPayoutEligibility(row,30,now).amountPiasters,1000)
  for (const payment_status of ['failed','ready','needs_review',null]) assert.equal(calculateTestPayoutEligibility({...row,payment_status},30,now).reason,'payment_unconfirmed')
  assert.equal(calculateTestPayoutEligibility({...row,has_return:true},30,now).reason,'return_exists')
  assert.equal(calculateTestPayoutEligibility({...row,order_items:JSON.stringify([{productId:'one',quantity:1,unitPrice:5}])},30,now).reason,'invalid_snapshot')
})

const url=process.env.NOOR_TEST_POSTGRES_URL
test('simulated bookings and payouts are isolated, idempotent and held on returns', {skip:!url}, async t => {
  const schema='testsvc_'+randomUUID().replaceAll('-',''), admin=new pg.Client({connectionString:url}); await admin.connect(); await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`})
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  const now=new Date().toISOString()
  for (const [id,email] of [['buyer','buyer@example.test'],['seller1','one@example.test'],['seller2','two@example.test']]) await pool.query("INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$1,'hash','customer',$3)",[id,email,now])
  await pool.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ('s1','seller1','One','active',$1,$1),('s2','seller2','Two','active',$1,$1)",[now])
  const lines=[{productId:'one',name:'First',unitPrice:5,quantity:2},{productId:'two',name:'Other seller',unitPrice:8,quantity:1}]
  const quote={currency:'EGP',totalPiasters:2000}
  await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,egypt_quote,payment_method) VALUES ('order1','token','key','{}',$1,18,'confirmed',$2,'buyer',$3,'cash_on_delivery')",[JSON.stringify(lines),now,JSON.stringify(quote)])
  await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ('f1','order1','s1',$1,'pending',$3,$3),('f2','order1','s2',$2,'pending',$3,$3)",[JSON.stringify([{productId:'one',name:'First',quantity:2}]),JSON.stringify([{productId:'two',name:'Other seller',quantity:1}]),now])
  const attempts=await Promise.all(Array.from({length:4},()=>bookTestCourier(pool,'seller1','f1')))
  assert.equal(attempts.filter(result=>result.created).length,1)
  assert.equal(new Set(attempts.map(result=>result.booking.trackingNumber)).size,1)
  assert.match(attempts[0].booking.trackingNumber,/^ZQ-TEST-/)
  assert.equal((await pool.query("SELECT status FROM seller_fulfillments WHERE id='f1'")).rows[0].status,'pending')
  const shipments=await listCustomerSellerShipments(pool,'order1')
  assert.equal(shipments.find(item=>item.seller.id==='s1').courierMode,'test')
  assert.equal(shipments.find(item=>item.seller.id==='s1').courierBookingStatus,'simulated')
  assert.equal(shipments.find(item=>item.seller.id==='s2').courierMode,'manual')
  await assert.rejects(bookTestCourier(pool,'seller2','f1'), err=>err.status===404)
  assert.deepEqual((await listTestBookings(pool,'seller2')),[])
  assert.equal((await getTestPayoutEligibility(pool,'f1',0)).reason,'not_delivered')
  await pool.query("UPDATE orders SET status='delivered' WHERE id='order1'")
  await pool.query("UPDATE seller_fulfillments SET status='delivered' WHERE order_id='order1'")
  await pool.query("INSERT INTO audit_log VALUES ('delivered-event','admin','order.delivered','order1',$1)",[now])
  assert.equal((await getTestPayoutEligibility(pool,'f1',30)).reason,'hold_period')
  assert.equal((await getTestPayoutEligibility(pool,'f1',0)).amountPiasters,1000)
  const payouts=await Promise.all(Array.from({length:4},()=>recordTestPayout(pool,'admin','f1',0)))
  assert.equal(payouts.filter(result=>result.created).length,1)
  assert.equal(new Set(payouts.map(result=>result.payout.id)).size,1)
  assert.equal(payouts[0].payout.amountPiasters,1000)
  assert.equal(payouts[0].payout.policy,'gross_items_no_fees_no_delivery')
  assert.deepEqual(await listTestPayouts(pool,'seller2'),[])
  await requestReturn(pool,'buyer','order1','The item arrived damaged')
  assert.equal((await listTestPayouts(pool,'seller1'))[0].status,'held')
  assert.equal((await recordTestPayout(pool,'admin','f1',0)).payout.status,'held')
  assert.equal((await getTestPayoutEligibility(pool,'f2',0)).reason,'return_exists')
  await assert.rejects(recordTestPayout(pool,'admin','f2',0),err=>err.status===409)
})

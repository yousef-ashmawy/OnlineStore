import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { sellerBostaConfig, setSellerBostaLocation, getSellerBostaLocation, bookSellerBosta, listSellerBostaBookings, listSiteSellerBostaBookings, reconcileSellerBosta, verifySellerBostaStatus } from '../src/postgres-seller-bosta.js'
import { changeSellerFulfillment, listCustomerSellerShipments } from '../src/postgres-seller-fulfillment.js'
import { changeOrderStatus } from '../src/postgres-admin.js'
import { createShipmentAllocations, reviewShipmentAllocations } from '../src/shipment-allocations.js'

test('live seller Bosta requires every explicit production setting', () => {
  const env={NODE_ENV:'production',NOOR_BOSTA_ENABLED:'true',NOOR_BOSTA_SELLER_MODE:'live',NOOR_BOSTA_SELLER_COD_POLICY:'platform_collects_per_shipment',NOOR_BOSTA_API_KEY:'test-key'}
  assert.ok(sellerBostaConfig(env))
  for (const [key,value] of [['NODE_ENV','development'],['NOOR_BOSTA_ENABLED','false'],['NOOR_BOSTA_SELLER_MODE','test'],['NOOR_BOSTA_SELLER_COD_POLICY',''],['NOOR_BOSTA_API_KEY','']]) assert.equal(sellerBostaConfig({...env,[key]:value}),null)
})

const url=process.env.NOOR_TEST_POSTGRES_URL
test('seller Bosta booking is scoped, fails closed and reconciles ambiguous responses', {skip:!url}, async t => {
  const schema='bostaqa_'+randomUUID().replaceAll('-',''), admin=new pg.Client({connectionString:url}); await admin.connect(); await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`})
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  const now=new Date().toISOString()
  for (const [id,email,role] of [['admin','admin@example.test','admin'],['seller','seller@example.test','customer'],['other','other@example.test','customer']]) await pool.query('INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$1,$3,$4,$5)',[id,email,'hash',role,now])
  await pool.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ('s1','seller','One','active',$1,$1),('s2','other','Two','active',$1,$1)",[now])
  assert.equal(await getSellerBostaLocation(pool,'s1'),null)
  await assert.rejects(setSellerBostaLocation(pool,'admin','s1',{businessLocationId:'warehouse-1',verifiedWithBosta:false}),err=>err.status===400)
  assert.equal((await setSellerBostaLocation(pool,'admin','s1',{businessLocationId:'warehouse-1',verifiedWithBosta:true})).businessLocationId,'warehouse-1')
  const items=[{productId:'p1',name:'Seller item',unitPrice:100,quantity:1}], own=[{productId:'p1',name:'Seller item',quantity:1}]
  const customer={name:'PRIVATE BUYER',email:'private@example.test',address:'PRIVATE STREET 123',phone:'01012345678'}
  async function make(id, options={}) {
    const lines=options.mixed ? [...items,{productId:'platform',name:'Platform',unitPrice:1,quantity:1}] : items
    const quote={currency:'EGP',lines,subtotalPiasters:options.mixed?10100:10000,deliveryPiasters:2500,totalPiasters:options.mixed?12600:12500,deliveryBreakdown:[{seller:{id:'s1'},feePiasters:2500},...(options.mixed?[{seller:null,feePiasters:0}]:[])]}
    await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,egypt_quote,payment_method,production_checkout) VALUES ($1,'token',$1,$2,$3,100,'confirmed',$4,'seller',$5,$6,$7)",[id,JSON.stringify(customer),JSON.stringify(lines),now,JSON.stringify(quote),options.paymentMethod || 'cash_on_delivery',options.production !== false])
    await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ($1,$2,'s1',$3,'pending',$4,$4)",['f-'+id,id,JSON.stringify(own),now])
    await createShipmentAllocations(pool,id,quote,[{id:'p1',seller_id:'s1'},...(options.mixed?[{id:'platform',seller_id:null}]:[])],now)
    if (!options.unreviewed) await reviewShipmentAllocations(pool,'admin',id,{checkedAllocation:true,expectedTotalPiasters:quote.totalPiasters,policy:'platform_collects_per_shipment'})
  }
  await make('one'); await make('timeout'); await make('concurrent'); await make('mixed',{mixed:true}); await make('unreviewed',{unreviewed:true}); await make('demo',{production:false}); await make('online',{paymentMethod:'paymob'})
  const config={apiKey:'private-api-key'}, address={city:'Cairo',districtId:'district-1'}
  let calls=0
  const fake=async ({apiKey,environment,payload}) => { calls++; assert.equal(apiKey,'private-api-key'); assert.equal(environment,'production'); assert.equal(payload.businessLocationId,'warehouse-1'); assert.equal(payload.cod,125); assert.equal(payload.businessReference,'f-one'); assert.equal(payload.receiver.firstName,'PRIVATE'); return {data:{trackingNumber:'TRACK-ONE'}} }
  await assert.rejects(bookSellerBosta(pool,'other','f-one',address,config,fake),err=>err.status===404)
  await assert.rejects(bookSellerBosta(pool,'seller','f-unreviewed',address,config,fake),err=>err.status===409)
  await assert.rejects(bookSellerBosta(pool,'seller','f-demo',address,config,fake),err=>err.status===409)
  await assert.rejects(bookSellerBosta(pool,'seller','f-online',address,config,fake),err=>err.status===409)
  assert.equal(calls,0)
  const mixedBooking=await bookSellerBosta(pool,'seller','f-mixed',address,config,async ({payload}) => { assert.equal(payload.cod,125); return {data:{trackingNumber:'TRACK-MIXED'}} })
  assert.equal(mixedBooking.booking.state,'booked')
  const booked=await bookSellerBosta(pool,'seller','f-one',address,config,fake)
  assert.equal(booked.created,true); assert.equal(booked.booking.state,'booked'); assert.equal(calls,1)
  assert.ok(!JSON.stringify(booked).includes('PRIVATE')); assert.ok(!JSON.stringify(booked).includes('private-api-key'))
  assert.equal((await bookSellerBosta(pool,'seller','f-one',address,config,fake)).created,false)
  assert.equal(calls,1)
  let release, started
  const waiting=new Promise(resolve=>{ release=resolve }), entered=new Promise(resolve=>{ started=resolve })
  const first=bookSellerBosta(pool,'seller','f-concurrent',address,config,async()=>{ started(); await waiting; return {data:{trackingNumber:'TRACK-CONCURRENT'}} })
  await entered
  try { await assert.rejects(bookSellerBosta(pool,'seller','f-concurrent',address,config,fake),err=>err.status===409) } finally { release() }
  assert.equal((await first).booking.state,'booked')
  assert.equal((await pool.query("SELECT status FROM seller_fulfillments WHERE id='f-one'")).rows[0].status,'pending')
  const customerView=await listCustomerSellerShipments(pool,'one')
  assert.equal(customerView[0].courierMode,'live'); assert.equal(customerView[0].courierBookingStatus,'booked'); assert.equal(customerView[0].status,'pending')
  assert.equal((await listSellerBostaBookings(pool,'other')).length,0)
  await assert.rejects(changeSellerFulfillment(pool,'seller','f-one',{status:'shipped',carrier:'Bosta',trackingNumber:'TRACK-ONE',trackingUrl:''}),err=>err.status===409)
  await assert.rejects(changeOrderStatus(pool,'admin','one','cancelled'),err=>err.status===409)
  await assert.rejects(verifySellerBostaStatus(pool,'admin','f-one',{status:'shipped',checkedBosta:false}),err=>err.status===400)
  await assert.rejects(verifySellerBostaStatus(pool,'admin','f-one',{status:'delivered',checkedBosta:true}),err=>err.status===409)
  await verifySellerBostaStatus(pool,'admin','f-one',{status:'shipped',checkedBosta:true})
  assert.equal((await pool.query("SELECT status FROM seller_fulfillments WHERE id='f-one'")).rows[0].status,'shipped')
  await verifySellerBostaStatus(pool,'admin','f-one',{status:'delivered',checkedBosta:true})
  assert.equal((await pool.query("SELECT status FROM seller_fulfillments WHERE id='f-one'")).rows[0].status,'delivered')
  const siteView=(await listSiteSellerBostaBookings(pool)).find(item=>item.fulfillmentId==='f-one')
  assert.equal(siteView.fulfillmentStatus,'delivered'); assert.equal(siteView.orderStatus,'confirmed')
  assert.ok(!JSON.stringify(siteView).includes('PRIVATE'))
  await assert.rejects(bookSellerBosta(pool,'seller','f-timeout',address,config,async()=>{ throw Error('timeout') }),err=>err.status===502)
  assert.equal((await pool.query("SELECT state FROM seller_bosta_bookings WHERE fulfillment_id='f-timeout'")).rows[0].state,'needs_review')
  await assert.rejects(bookSellerBosta(pool,'seller','f-timeout',address,config,fake),err=>err.status===409)
  await assert.rejects(setSellerBostaLocation(pool,'admin','s1',{businessLocationId:'warehouse-2',verifiedWithBosta:true}),err=>err.status===409)
  await assert.rejects(reconcileSellerBosta(pool,'admin','f-timeout',{outcome:'not_booked',checkedBosta:false}),err=>err.status===400)
  assert.equal((await reconcileSellerBosta(pool,'admin','f-timeout',{outcome:'not_booked',checkedBosta:true})).state,'not_booked')
  assert.equal((await bookSellerBosta(pool,'seller','f-timeout',address,config,async()=>({data:{trackingNumber:'TRACK-TWO'}}))).booking.state,'booked')
})

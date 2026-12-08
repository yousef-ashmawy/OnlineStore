import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import { createShipmentAllocations, reviewShipmentAllocations, getShipmentAllocations } from '../src/shipment-allocations.js'
import { setSellerBostaLocation, bookSellerBosta, verifySellerBostaStatus } from '../src/postgres-seller-bosta.js'
import { bookBosta } from '../src/postgres-bosta.js'
import { updatePlatformFulfillment } from '../src/postgres-platform-fulfillment.js'
import { changeOrderStatus } from '../src/postgres-admin.js'

const url=process.env.NOOR_TEST_POSTGRES_URL
test('reviewed mixed COD is allocated once across independent Bosta shipments', {skip:!url}, async t => {
  const schema='mixedqa_'+randomUUID().replaceAll('-',''), admin=new pg.Client({connectionString:url}); await admin.connect(); await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`})
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  const now=new Date().toISOString()
  for (const [id,email,role] of [['admin','admin@example.test','admin'],['seller1','one@example.test','customer'],['seller2','two@example.test','customer']]) await pool.query('INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$1,$3,$4,$5)',[id,email,'hash',role,now])
  await pool.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ('s1','seller1','One','active',$1,$1),('s2','seller2','Two','active',$1,$1)",[now])
  await setSellerBostaLocation(pool,'admin','s1',{businessLocationId:'warehouse1',verifiedWithBosta:true}); await setSellerBostaLocation(pool,'admin','s2',{businessLocationId:'warehouse2',verifiedWithBosta:true})
  const lines=[{productId:'p1',name:'One',unitPrice:100,quantity:1},{productId:'p2',name:'Two',unitPrice:200,quantity:1},{productId:'p3',name:'Platform',unitPrice:300,quantity:1}]
  const quote={currency:'EGP',lines,subtotalPiasters:60000,deliveryPiasters:6000,totalPiasters:66000,deliveryBreakdown:[{seller:{id:'s1'},feePiasters:1000},{seller:{id:'s2'},feePiasters:2000},{seller:null,feePiasters:3000}]}
  const customer={name:'Private Customer',email:'private@example.test',address:'123 Private Street',phone:'01012345678'}
  await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,egypt_quote,payment_method,production_checkout) VALUES ('mixed','token','key',$1,$2,600,'confirmed',$3,'seller1',$4,'cash_on_delivery',true)",[JSON.stringify(customer),JSON.stringify(lines),now,JSON.stringify(quote)])
  for (const [id,seller,product,name] of [['f1','s1','p1','One'],['f2','s2','p2','Two']]) await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ($1,'mixed',$2,$3,'pending',$4,$4)",[id,seller,JSON.stringify([{productId:product,name,quantity:1}]),now])
  await createShipmentAllocations(pool,'mixed',quote,[{id:'p1',seller_id:'s1'},{id:'p2',seller_id:'s2'},{id:'p3',seller_id:null}],now)
  const config={apiKey:'private-key',allowPrepaid:false}, addr={city:'Cairo',districtId:'district'}, requests=[]
  const fake=async ({payload}) => { requests.push(payload); return {data:{trackingNumber:'TRACK-'+requests.length}} }
  await assert.rejects(bookSellerBosta(pool,'seller1','f1',addr,config,fake),err=>err.status===409)
  await assert.rejects(reviewShipmentAllocations(pool,'admin','mixed',{checkedAllocation:true,expectedTotalPiasters:65999,policy:'platform_collects_per_shipment'}),err=>err.status===409)
  await reviewShipmentAllocations(pool,'admin','mixed',{checkedAllocation:true,expectedTotalPiasters:66000,policy:'platform_collects_per_shipment'})
  assert.equal((await getShipmentAllocations(pool,'mixed')).totalPiasters,66000)
  await assert.rejects(pool.query("UPDATE shipment_allocations SET total_piasters=1 WHERE order_id='mixed'"))
  await assert.rejects(pool.query("DELETE FROM shipment_allocation_reviews WHERE order_id='mixed'"))
  await bookSellerBosta(pool,'seller1','f1',addr,config,fake)
  await bookSellerBosta(pool,'seller2','f2',addr,config,fake)
  await bookBosta(pool,'admin','mixed',addr,'private-key',fake,config)
  assert.deepEqual(requests.map(request=>request.cod),[110,220,330])
  assert.equal(requests.reduce((sum,request)=>sum+request.cod,0),660)
  assert.equal(new Set(requests.map(request=>request.businessReference)).size,3)
  await bookSellerBosta(pool,'seller1','f1',addr,config,fake)
  await bookBosta(pool,'admin','mixed',addr,'private-key',fake,config)
  assert.equal(requests.length,3,'retries do not create duplicate shipments')
  await assert.rejects(changeOrderStatus(pool,'admin','mixed','shipped'),err=>err.status===409)
  await verifySellerBostaStatus(pool,'admin','f1',{status:'shipped',checkedBosta:true}); await verifySellerBostaStatus(pool,'admin','f2',{status:'shipped',checkedBosta:true})
  await assert.rejects(changeOrderStatus(pool,'admin','mixed','shipped'),err=>err.status===409)
  await updatePlatformFulfillment(pool,'admin','mixed',{status:'shipped',checkedCarrier:true})
  await changeOrderStatus(pool,'admin','mixed','shipped')
  await verifySellerBostaStatus(pool,'admin','f1',{status:'delivered',checkedBosta:true}); await verifySellerBostaStatus(pool,'admin','f2',{status:'delivered',checkedBosta:true})
  await assert.rejects(changeOrderStatus(pool,'admin','mixed','delivered'),err=>err.status===409)
  await updatePlatformFulfillment(pool,'admin','mixed',{status:'delivered',checkedCarrier:true})
  await changeOrderStatus(pool,'admin','mixed','delivered')
  const prepaidLines=[{productId:'p1',name:'One',unitPrice:100,quantity:1}]
  const prepaidQuote={currency:'EGP',lines:prepaidLines,subtotalPiasters:10000,deliveryPiasters:1000,totalPiasters:11000,deliveryBreakdown:[{seller:{id:'s1'},feePiasters:1000}]}
  await pool.query("INSERT INTO orders (id,access_token,idempotency_key,customer,items,subtotal,status,created_at,user_id,egypt_quote,payment_method,payment_mode,production_checkout) VALUES ('prepaid','token','key-prepaid',$1,$2,100,'confirmed',$3,'seller1',$4,'paymob','live',true)",[JSON.stringify(customer),JSON.stringify(prepaidLines),now,JSON.stringify(prepaidQuote)])
  await pool.query("INSERT INTO seller_fulfillments (id,order_id,seller_id,items,status,created_at,updated_at) VALUES ('prepaid-f','prepaid','s1',$1,'pending',$2,$2)",[JSON.stringify([{productId:'p1',name:'One',quantity:1}]),now])
  await createShipmentAllocations(pool,'prepaid',prepaidQuote,[{id:'p1',seller_id:'s1'}],now)
  await reviewShipmentAllocations(pool,'admin','prepaid',{checkedAllocation:true,expectedTotalPiasters:11000,policy:'platform_collects_per_shipment'})
  await pool.query("INSERT INTO paymob_attempts (order_id,state,integration_id,amount_piasters,created_at,updated_at,provider_mode) VALUES ('prepaid','paid',42,11000,$1,$1,'test')",[now])
  const prepaidConfig={...config,allowPrepaid:true}
  await assert.rejects(bookSellerBosta(pool,'seller1','prepaid-f',addr,prepaidConfig,fake),err=>err.status===409)
  await pool.query("UPDATE paymob_attempts SET provider_mode='live' WHERE order_id='prepaid'")
  await assert.rejects(bookSellerBosta(pool,'seller1','prepaid-f',addr,prepaidConfig,fake),err=>err.status===409)
  await pool.query("INSERT INTO paymob_transactions VALUES (123,'prepaid','paid',$1)",[now])
  await assert.rejects(bookSellerBosta(pool,'seller1','prepaid-f',addr,config,fake),err=>err.status===409)
  let prepaidCod=null
  await bookSellerBosta(pool,'seller1','prepaid-f',addr,prepaidConfig,async ({payload}) => { prepaidCod=payload.cod; return {data:{trackingNumber:'PREPAID-1'}} })
  assert.equal(prepaidCod,0,'only a verified live paid order creates a zero-COD carrier booking')
})

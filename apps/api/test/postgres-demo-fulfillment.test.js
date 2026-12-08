import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import pg from 'pg'

const url = process.env.NOOR_TEST_POSTGRES_URL
test('local demo fulfillment is opt-in, owner-only, atomic and idempotent', { skip: !url }, async t => {
  const schema = 'demoqa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString: url }); await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
  const servers = []
  t.after(async () => {
    for (const server of servers) if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) }
    await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end()
  })
  const baseEnv = { ...process.env, DATABASE_URL: url, PGOPTIONS: `-c search_path=${schema}` }
  const migration = spawn(process.execPath, [resolve('scripts/migrate-postgres.js')], { env: baseEnv, stdio: 'ignore' })
  assert.equal(await new Promise(resolve => migration.once('exit', resolve)), 0)
  const product = { id:'demo-p', name:'Demo product', brand:'Demo', category:'electronics', price:114, egpPrice:114, egyptVatBps:1400, demo:true, image:'https://example.test/image.png' }
  await pool.query('INSERT INTO products VALUES ($1,$2,$3,$4)', [product.id, JSON.stringify(product), 10, 1])
  async function start(flag, production = false, host = '127.0.0.1') {
    const socket = createServer(); await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
    const port = socket.address().port; await new Promise(resolve => socket.close(resolve))
    const server = spawn(process.execPath, [resolve('src/server.js')], { env: { ...baseEnv, PORT:String(port), NOOR_HOST:host, NODE_ENV: production ? 'production' : 'development', NOOR_POSTGRES_PREVIEW:production ? '' : 'true', NOOR_DEMO_FULFILLMENT:flag, NOOR_TEST_COURIER_ENABLED:'true', NOOR_TEST_PAYOUTS_ENABLED:'true', NOOR_TEST_PAYOUT_HOLD_DAYS:'0', NOOR_PUBLIC_URL:'https://example.test', NOOR_CORS_ORIGIN:'https://example.test', NOOR_PAYMOB_MODE:'', NOOR_BOSTA_ENABLED:'false' }, stdio:'ignore' }); servers.push(server)
    const origin = `http://127.0.0.1:${port}`
    let ready = false; for (let i=0; i<100 && !ready; i++) { try { ready = (await fetch(origin+'/api/health')).ok } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve,50)) }
    assert.ok(ready, 'API started')
    return async (path, { method='GET', token, key, body } = {}) => {
      const response = await fetch(origin+path, { method, headers: { 'Content-Type':'application/json', ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key':key } : {}) }, ...(body ? { body:JSON.stringify(body) } : {}) })
      const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
      return { status:response.status, body:data }
    }
  }
  const disabled = await start('false'), enabled = await start('true'), production = await start('true', true), networkBound = await start('true', false, '0.0.0.0')
  assert.deepEqual((await disabled('/api/demo/capabilities')).body, { deliverySimulation:false, returnApprovalSimulation:false })
  assert.deepEqual((await production('/api/demo/capabilities')).body, { deliverySimulation:false, returnApprovalSimulation:false })
  assert.deepEqual((await networkBound('/api/demo/capabilities')).body, { deliverySimulation:false, returnApprovalSimulation:false })
  assert.deepEqual((await enabled('/api/demo/capabilities')).body, { deliverySimulation:true, returnApprovalSimulation:true })
  const customer = await enabled('/api/auth/register',{method:'POST',body:{name:'Customer',email:'demo-owner@example.test',password:'test-password-1234'}})
  const other = await enabled('/api/auth/register',{method:'POST',body:{name:'Other',email:'demo-other@example.test',password:'test-password-1234'}})
  assert.equal(customer.status,201); assert.equal(other.status,201)
  const token=customer.body.token, otherToken=other.body.token
  const siteAdmin = await enabled('/api/auth/register',{method:'POST',body:{name:'Site Admin',email:'demo-admin@example.test',password:'test-password-1234'}})
  assert.equal(siteAdmin.status,201)
  await pool.query("UPDATE users SET role='admin' WHERE id=$1",[siteAdmin.body.user.id])
  const adminToken=siteAdmin.body.token
  assert.equal((await enabled('/api/admin/test-services',{token})).status,403)
  assert.deepEqual((await enabled('/api/admin/test-services',{token:adminToken})).body,{courierEnabled:true,payoutsEnabled:true,holdDays:0})
  assert.equal((await production('/api/admin/test-services',{token:adminToken})).body.payoutsEnabled,false)
  assert.equal((await networkBound('/api/admin/test-services',{token:adminToken})).body.courierEnabled,false)
  assert.equal((await production('/api/admin/test-payouts',{method:'POST',token:adminToken,body:{fulfillmentId:'test'}})).status,404)
  assert.equal((await networkBound('/api/admin/test-payouts',{method:'POST',token:adminToken,body:{fulfillmentId:'test'}})).status,404)
  await pool.query('UPDATE users SET email_verified=1 WHERE id=$1', [customer.body.user.id])
  const items=[{productId:product.id,quantity:1}], quote=(await enabled('/api/egypt/quote',{method:'POST',body:{items}})).body
  const customerDetails={name:'Customer',email:'demo-owner@example.test',address:'10 Test Street, Cairo',phone:'٠١٠۱۲۳۴۵۶۷۸'}
  const created=await enabled('/api/egypt/orders',{method:'POST',token,key:'demo-fulfillment-1',body:{customer:customerDetails,items,expectedQuote:quote,paymentMethod:'cash_on_delivery'}})
  assert.equal(created.status,201)
  const orderPath=`/api/demo/my/orders/${created.body.id}/deliver`
  assert.equal(JSON.parse((await pool.query('SELECT customer FROM orders WHERE id=$1',[created.body.id])).rows[0].customer).phone,'01012345678')
  assert.equal((await disabled(orderPath,{method:'POST',token})).status,404)
  assert.equal((await production(orderPath,{method:'POST',token})).status,404)
  assert.equal((await networkBound(orderPath,{method:'POST',token})).status,404)
  assert.equal((await enabled(orderPath,{method:'POST'})).status,401)
  assert.equal((await enabled(orderPath,{method:'POST',token:otherToken})).status,404)
  const results=await Promise.all([enabled(orderPath,{method:'POST',token}),enabled(orderPath,{method:'POST',token})])
  assert.deepEqual(results.map(r=>r.status),[200,200]); assert.ok(results.every(r=>r.body.status==='delivered' && r.body.demoDeliverySimulated === true))
  const audit=(await pool.query("SELECT action FROM audit_log WHERE target=$1 AND action IN ('order.confirmed','order.shipped','order.delivered','demo.delivery_simulated') ORDER BY action",[created.body.id])).rows.map(r=>r.action)
  assert.deepEqual(audit,['demo.delivery_simulated','order.confirmed','order.delivered','order.shipped'])
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE body LIKE $1',[`%${created.body.id}%`])).rows[0].n,4)
  const approvalPath=`/api/demo/my/orders/${created.body.id}/return/approve`
  assert.equal((await enabled(approvalPath,{method:'POST',token})).status,409)
  assert.equal((await enabled(`/api/my/orders/${created.body.id}/return`,{method:'POST',token,body:{reason:'Item arrived damaged'}})).status,201)
  assert.equal((await disabled(approvalPath,{method:'POST',token})).status,404)
  assert.equal((await production(approvalPath,{method:'POST',token})).status,404)
  assert.equal((await networkBound(approvalPath,{method:'POST',token})).status,404)
  assert.equal((await enabled(approvalPath,{method:'POST'})).status,401)
  assert.equal((await enabled(approvalPath,{method:'POST',token:otherToken})).status,404)
  await pool.query("INSERT INTO bosta_bookings (order_id,state,created_at,updated_at) VALUES ($1,'booked',$2,$2)",[created.body.id,new Date().toISOString()])
  assert.equal((await enabled(approvalPath,{method:'POST',token})).status,409)
  await pool.query('DELETE FROM bosta_bookings WHERE order_id=$1',[created.body.id])
  const approvals=await Promise.all([enabled(approvalPath,{method:'POST',token}),enabled(approvalPath,{method:'POST',token})])
  assert.deepEqual(approvals.map(r=>r.status),[200,200]); assert.ok(approvals.every(r=>r.body.returnRequest.status==='approved'))
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action='demo.return_approved' AND target=$1",[created.body.id])).rows[0].n,1)
  assert.equal((await production('/api/my/orders',{token})).body.find(o=>o.id===created.body.id).demoDeliverySimulated,undefined)
  const second=await enabled('/api/egypt/orders',{method:'POST',token,key:'demo-fulfillment-2',body:{customer:customerDetails,items,expectedQuote:quote,paymentMethod:'cash_on_delivery'}})
  assert.equal(second.status,201)
  await pool.query("UPDATE orders SET status='cancelled' WHERE id=$1",[second.body.id])
  assert.equal((await enabled(`/api/demo/my/orders/${second.body.id}/deliver`,{method:'POST',token})).status,409)
  assert.equal((await enabled(`/api/demo/my/orders/${second.body.id}/return/approve`,{method:'POST',token})).status,409)
  await pool.query("UPDATE orders SET status='pending',payment_method='paymob' WHERE id=$1",[second.body.id])
  assert.equal((await enabled(`/api/demo/my/orders/${second.body.id}/deliver`,{method:'POST',token})).status,409)
  await pool.query("UPDATE orders SET payment_method='cash_on_delivery',shipment=$2 WHERE id=$1",[second.body.id,JSON.stringify({carrier:'Test',trackingNumber:'1'})])
  assert.equal((await enabled(`/api/demo/my/orders/${second.body.id}/deliver`,{method:'POST',token})).status,409)
  await pool.query("UPDATE orders SET status='delivered',shipment=NULL WHERE id=$1",[second.body.id])
  assert.equal((await enabled(`/api/my/orders/${second.body.id}/return`,{method:'POST',token,body:{reason:'Item arrived damaged'}})).status,201)
  assert.equal((await enabled(`/api/demo/my/orders/${second.body.id}/return/approve`,{method:'POST',token})).status,409, 'non-simulated delivery cannot receive demo approval')
})

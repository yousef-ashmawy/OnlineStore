import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { transactionMessage } from '../src/providers/paymob.js'

test('test-mode online checkout binds signed callbacks to an order and prevents duplicates', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-paymob-test-'))
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const server = spawn(process.execPath, ['--require', resolve('test/paymob-mock.cjs'), resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, PORT: String(port), NOOR_DATA_FILE: join(directory, 'test.sqlite'), NOOR_ADMIN_EMAIL: 'admin@example.test', NOOR_ADMIN_PASSWORD: 'test-password-1234', NOOR_PUBLIC_URL: 'https://example.test', NOOR_PAYMOB_MODE: 'test', NOOR_PAYMOB_SECRET_KEY: 'egy_sk_test_fake', NOOR_PAYMOB_PUBLIC_KEY: 'egy_pk_test_fake', NOOR_PAYMOB_HMAC_SECRET: 'test-hmac', NOOR_PAYMOB_INTEGRATION_ID: '42' }, stdio: 'ignore' })
  t.after(async () => { if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) } await rm(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${port}`
  let ready = false
  for (let i = 0; i < 100 && !ready; i++) { try { ready = (await fetch(origin + '/api/health')).ok } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 50)) }
  assert.ok(ready)
  async function request(path, { token, key, body, method = 'GET' } = {}) { const response = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text } return { status: response.status, body: data } }
  const admin = await request('/api/auth/login', { method: 'POST', body: { email: 'admin@example.test', password: 'test-password-1234' } })
  await request('/api/admin/products/p1', { method: 'PATCH', token: admin.body.token, body: { egpPrice: 114 } })
  const customer = await request('/api/auth/register', { method: 'POST', body: { name: 'Test Customer', email: 'customer@example.test', password: 'test-password-1234' } })
  const items = [{ productId: 'p1', quantity: 1 }]
  const quote = await request('/api/egypt/quote', { method: 'POST', body: { items } })
  assert.ok(quote.body.paymentMethods.includes('paymob'))
  const body = { customer: { name: 'Test Customer', email: 'customer@example.test', address: 'Test Street, Cairo', phone: '01012345678' }, items, expectedQuote: quote.body, paymentMethod: 'paymob' }
  const order = await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'paymob-test-1', body })
  assert.equal(order.status, 201)
  assert.equal(order.body.paymentStatus, 'not_started')
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'confirmed' } })).status, 409)
  const payment = await request(`/api/my/orders/${order.body.id}/paymob`, { method: 'POST', token: customer.body.token })
  assert.equal(payment.status, 200)
  assert.equal(new URL(payment.body.checkoutUrl).hostname, 'eg.checkout.paymob.com')
  assert.equal((await request(`/api/my/orders/${order.body.id}/cancel`, { method: 'POST', token: customer.body.token })).status, 409)
  const tx = { amount_cents: 16400, created_at: '2024-06-13T11:33:44.592345', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 321, integration_id: 42, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 1001 }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true }
  const signature = createHmac('sha512', 'test-hmac').update(transactionMessage(tx)).digest('hex')
  assert.equal((await request('/api/paymob/callback?hmac=invalid', { method: 'POST', body: { type: 'TRANSACTION', obj: tx } })).status, 400)
  assert.equal((await request(`/api/paymob/callback?hmac=${signature}`, { method: 'POST', body: { type: 'TRANSACTION', obj: { ...tx, amount_cents: 1 } } })).status, 400)
  assert.equal((await request(`/api/paymob/callback?hmac=${signature}`, { method: 'POST', body: { type: 'TRANSACTION', obj: tx } })).status, 200)
  assert.equal((await request(`/api/paymob/callback?hmac=${signature}`, { method: 'POST', body: { type: 'TRANSACTION', obj: tx } })).status, 200)
  assert.equal((await request('/api/my/orders', { token: customer.body.token })).body[0].paymentStatus, 'paid')
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'confirmed' } })).status, 200)
  const otherBody = { ...body, customer: { ...body.customer, phone: '01099999999' } }
  const other = await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'paymob-test-2', body: otherBody })
  assert.equal((await request(`/api/my/orders/${other.body.id}/paymob`, { method: 'POST', token: customer.body.token })).status, 502)
  assert.equal((await request(`/api/my/orders/${other.body.id}/paymob`, { method: 'POST', token: customer.body.token })).status, 409)
  assert.equal((await request(`/api/my/orders/${other.body.id}/cancel`, { method: 'POST', token: customer.body.token })).status, 409)
})

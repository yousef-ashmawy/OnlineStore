import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'

test('Egypt checkout requires and stores a delivery phone and safely retries', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-order-test-'))
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const server = spawn(process.execPath, ['--require', resolve('test/bosta-mock.cjs'), resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, PORT: String(port), NOOR_DATA_FILE: join(directory, 'test.sqlite'), NOOR_ADMIN_EMAIL: 'admin@example.test', NOOR_ADMIN_PASSWORD: 'test-password-1234', NOOR_BOSTA_ENABLED: 'true', NOOR_BOSTA_API_KEY: 'test-key' }, stdio: 'ignore' })
  t.after(async () => { if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) } await rm(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${port}`
  let ready = false
  for (let i = 0; i < 100 && !ready; i++) { try { ready = (await fetch(origin + '/api/health')).ok } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 50)) }
  assert.ok(ready, 'test API must start')
  async function request(path, { token, key, body, method = 'GET' } = {}) {
    const response = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, body: await response.json() }
  }
  const admin = await request('/api/auth/login', { method: 'POST', body: { email: 'admin@example.test', password: 'test-password-1234' } })
  assert.equal(admin.status, 200)
  assert.equal((await request('/api/admin/products/p1', { method: 'PATCH', token: admin.body.token, body: { egpPrice: 114, nameAr: 'منتج تجريبي' } })).status, 200)
  const customer = await request('/api/auth/register', { method: 'POST', body: { name: 'Test Customer', email: 'customer@example.test', password: 'test-password-1234' } })
  assert.equal(customer.status, 201)
  const items = [{ productId: 'p1', quantity: 1 }]
  const quote = await request('/api/egypt/quote', { method: 'POST', body: { items } })
  assert.equal(quote.status, 200)
  assert.equal(quote.body.lines[0].nameAr, 'منتج تجريبي')
  const body = { customer: { name: 'Test Customer', email: 'customer@example.test', address: 'Test Street, Cairo', phone: '+20 100 123 4567' }, items, expectedQuote: quote.body }
  const order = await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'test-order-1', body })
  assert.equal(order.status, 201)
  assert.equal(order.body.items[0].nameAr, 'منتج تجريبي')
  const retry = await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'test-order-1', body })
  assert.equal(retry.body.id, order.body.id)
  const orders = await request('/api/admin/orders', { token: admin.body.token })
  assert.equal(orders.body[0].customer.phone, body.customer.phone)
  assert.equal((await request(`/api/admin/orders/${order.body.id}/bosta`, { method: 'POST', token: customer.body.token, body: { city: 'Cairo', districtId: 'test' } })).status, 403)
  assert.equal((await request(`/api/admin/orders/${order.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'Cairo', districtId: 'test-district' } })).status, 409)
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'confirmed' } })).status, 200)
  const booking = await request(`/api/admin/orders/${order.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'Cairo', districtId: 'test-district' } })
  assert.equal(booking.status, 200)
  assert.equal(booking.body.shipment.trackingNumber, 'TEST-123')
  assert.equal((await request(`/api/admin/orders/${order.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'Cairo', districtId: 'test-district' } })).status, 409)
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'cancelled' } })).status, 409)
  assert.equal((await request(`/api/my/orders/${order.body.id}/return`, { method: 'POST', token: customer.body.token, body: { reason: 'Item is damaged' } })).status, 409)
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'shipped' } })).status, 200)
  assert.equal((await request(`/api/admin/orders/${order.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'delivered' } })).status, 200)
  assert.equal((await request(`/api/my/orders/${order.body.id}/return`, { method: 'POST', token: customer.body.token, body: { reason: 'short' } })).status, 400)
  const returned = await request(`/api/my/orders/${order.body.id}/return`, { method: 'POST', token: customer.body.token, body: { reason: 'Item is damaged' } })
  assert.equal(returned.status, 201)
  assert.equal(returned.body.returnRequest.status, 'requested')
  assert.equal((await request(`/api/my/orders/${order.body.id}/return`, { method: 'POST', token: customer.body.token, body: { reason: 'Item is damaged' } })).status, 409)
  assert.equal((await request(`/api/admin/returns/${returned.body.returnRequest.id}`, { method: 'PATCH', token: customer.body.token, body: { status: 'approved' } })).status, 403)
  assert.equal((await request(`/api/admin/returns/${returned.body.returnRequest.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'approved' } })).body.returnRequest.status, 'approved')
  assert.equal((await request(`/api/admin/returns/${returned.body.returnRequest.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'declined' } })).status, 409)
  const second = await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'test-order-uncertain', body })
  assert.equal(second.status, 201)
  assert.equal((await request(`/api/admin/orders/${second.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'confirmed' } })).status, 200)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'ReviewCity', districtId: 'test-district' } })).status, 502)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'Cairo', districtId: 'test-district' } })).status, 409)
  assert.equal((await request(`/api/admin/orders/${second.body.id}`, { method: 'PATCH', token: admin.body.token, body: { status: 'cancelled' } })).status, 409)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta/reconcile`, { method: 'POST', token: customer.body.token, body: { outcome: 'not_booked', checkedBosta: true } })).status, 403)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta/reconcile`, { method: 'POST', token: admin.body.token, body: { outcome: 'not_booked' } })).status, 400)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta/reconcile`, { method: 'POST', token: admin.body.token, body: { outcome: 'not_booked', checkedBosta: true } })).status, 200)
  assert.equal((await request(`/api/admin/orders/${second.body.id}/bosta`, { method: 'POST', token: admin.body.token, body: { city: 'Cairo', districtId: 'test-district' } })).status, 200)
  const changedPhone = { ...body, customer: { ...body.customer, phone: '+20 101 999 9999' } }
  assert.equal((await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'test-order-1', body: changedPhone })).status, 409)
  const other = await request('/api/auth/register', { method: 'POST', body: { name: 'Other Customer', email: 'other@example.test', password: 'test-password-1234' } })
  assert.equal((await request(`/api/my/orders/${order.body.id}/return`, { method: 'POST', token: other.body.token, body: { reason: 'Item is damaged' } })).status, 404)
  assert.equal((await request('/api/egypt/orders', { method: 'POST', token: other.body.token, key: 'test-order-1', body })).status, 409)
  assert.equal((await request('/api/my/orders', { token: other.body.token })).body.length, 0)
  body.customer.phone = 'letters'
  assert.equal((await request('/api/egypt/orders', { method: 'POST', token: customer.body.token, key: 'test-order-2', body })).status, 400)
})

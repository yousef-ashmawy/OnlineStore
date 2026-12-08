import test from 'node:test'
import assert from 'node:assert/strict'
import { createAccountRequestGuard } from './account-request.mjs'

test('only the latest request for the active account may update orders', () => {
  let token = 'first-account'
  const guard = createAccountRequestGuard(() => token)
  const first = guard.begin(token)
  const newer = guard.begin(token)
  assert.equal(first(), false)
  assert.equal(newer(), true)
  token = null
  assert.equal(newer(), false)
  token = 'second-account'
  const second = guard.begin(token)
  assert.equal(newer(), false)
  assert.equal(second(), true)
  guard.invalidate()
  assert.equal(second(), false)
})

test('delayed admin orders cannot replace a newer provider view', async () => {
  const guard = createAccountRequestGuard(() => 'admin-token')
  const displayed = []
  let resolveOrders
  const delayedOrders = new Promise(resolve => { resolveOrders = resolve })
  const orderView = guard.begin('admin-token')
  const orders = delayedOrders.then(result => { if (orderView()) displayed.push(...result) })
  const providerView = guard.begin('admin-token')
  if (providerView()) displayed.push('provider cards')
  resolveOrders(['customer order'])
  await orders
  assert.deepEqual(displayed, ['provider cards'])
})

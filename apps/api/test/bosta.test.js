import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBostaDelivery } from '../src/providers/bosta.js'

test('Bosta client authenticates a delivery request and fails closed', async () => {
  let call
  const payload = { type: 10, receiver: { firstName: 'Test' }, dropOffAddress: { firstLine: 'Test street' } }
  const result = await createBostaDelivery({ environment: 'production', apiKey: 'test-key', payload, fetchImpl: async (url, options) => { call = { url, options }; return { ok: true, json: async () => ({ success: true, data: { trackingNumber: 'test-123' } }) } } })
  assert.equal(result.success, true)
  assert.equal(call.url, 'https://app.bosta.co/api/v2/deliveries?apiVersion=1')
  assert.equal(call.options.headers.Authorization, 'test-key')
  await assert.rejects(createBostaDelivery({ environment: 'sandbox', apiKey: 'test-key', payload: {} }), /not configured/)
  await assert.rejects(createBostaDelivery({ environment: 'production', apiKey: 'test-key', payload: {} }), /required/)
  await assert.rejects(createBostaDelivery({ environment: 'production', apiKey: 'test-key', payload, fetchImpl: async () => ({ ok: true, json: async () => ({ success: false, data: null }) }) }), /reconcile/)
  await assert.rejects(createBostaDelivery({ environment: 'production', apiKey: 'test-key', payload, fetchImpl: async () => ({ ok: true, json: async () => ({ success: true }) }) }), /reconcile/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { canSimulateDemoDelivery, demoDeliveryError } from './demo-delivery.mjs'

test('demo delivery errors explain known order conflicts in Arabic', () => {
  assert.match(demoDeliveryError('Only pending demo orders can be simulated.', 'ar'), /المعلقة/)
  assert.match(demoDeliveryError('Only Egypt cash-on-delivery demo orders can be simulated.', 'ar'), /الدفع عند الاستلام/)
  assert.match(demoDeliveryError('Orders with shipment details cannot be simulated.', 'ar'), /شحنة/)
  assert.match(demoDeliveryError('Courier orders cannot be simulated.', 'ar'), /شركة شحن/)
})

test('demo delivery failures have a safe localized fallback', () => {
  assert.equal(demoDeliveryError('Network request failed', 'ar'), 'تعذرت محاكاة التوصيل. حدّث الطلب وحاول مرة أخرى.')
  assert.equal(demoDeliveryError('', 'en'), 'Could not simulate delivery. Refresh the order and try again.')
  assert.equal(demoDeliveryError('Only pending demo orders can be simulated.', 'en'), 'Only pending demo orders can be simulated.')
})

test('demo delivery excludes orders with seller shipments', () => {
  const order = { status: 'pending', paymentMethod: 'cash_on_delivery', quote: {} }
  assert.equal(canSimulateDemoDelivery(order), true)
  assert.equal(canSimulateDemoDelivery({ ...order, sellerShipments: [] }), true)
  assert.equal(canSimulateDemoDelivery({ ...order, sellerShipments: [{ seller: { id: 's1', name: 'Test' } }] }), false)
})

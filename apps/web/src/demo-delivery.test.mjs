import test from 'node:test'
import assert from 'node:assert/strict'
import { canSimulateDemoDelivery, canSimulateDemoReturnApproval } from './demo-delivery.mjs'

test('delivery simulation is offered only for eligible demo cash orders', () => {
  const pending = { quote: {}, status: 'pending', paymentMethod: 'cash_on_delivery', shipment: null }
  assert.equal(canSimulateDemoDelivery(true, pending), true)
  for (const enabled of [false, null, undefined, 'true', 1]) assert.equal(canSimulateDemoDelivery(enabled, pending), false)
  for (const change of [{ quote: null }, { status: 'delivered' }, { status: 'cancelled' }, { paymentMethod: 'paymob' }, { shipment: {} }, { sellerShipments: [{ status: 'pending' }] }]) assert.equal(canSimulateDemoDelivery(true, { ...pending, ...change }), false)
  assert.equal(canSimulateDemoDelivery(true, null), false)
})

test('return approval is offered only for a requested return on a simulated demo delivery', () => {
  const order = { quote: {}, status: 'delivered', paymentMethod: 'cash_on_delivery', shipment: null, demoDeliverySimulated: true, returnRequest: { status: 'requested' } }
  assert.equal(canSimulateDemoReturnApproval(true, order), true)
  for (const enabled of [false, null, undefined, 'true', 1]) assert.equal(canSimulateDemoReturnApproval(enabled, order), false)
  for (const change of [{ quote: null }, { status: 'pending' }, { paymentMethod: 'paymob' }, { shipment: {} }, { demoDeliverySimulated: false }, { returnRequest: { status: 'approved' } }, { returnRequest: null }]) assert.equal(canSimulateDemoReturnApproval(true, { ...order, ...change }), false)
  assert.equal(canSimulateDemoReturnApproval(true, null), false)
})

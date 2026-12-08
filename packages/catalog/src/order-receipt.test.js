import test from 'node:test'
import assert from 'node:assert/strict'
import { orderReceipt } from './index.js'

const placed = { id: 'test-order', currency: 'EGP', quote: { totalPiasters: 16400 }, status: 'pending', paymentMethod: 'cash_on_delivery' }
const online = { ...placed, paymentMethod: 'paymob', paymentStatus: 'not_started' }

test('uses the captured order quote and localizes the reference and method display', () => {
  const receipt = orderReceipt(placed)
  assert.equal(receipt.reference, placed.id)
  assert.equal(receipt.total, 'EGP 164')
  assert.equal(receipt.paymentLabel, 'Cash on delivery')
  assert.equal(receipt.canContinuePayment, false)
  assert.equal(orderReceipt(placed, null, 'ar').total, '١٦٤ ج.م')
  assert.equal(orderReceipt(placed, null, 'ar').paymentLabel, 'الدفع عند الاستلام')
  assert.equal(orderReceipt({ ...placed, quote: null, subtotal: 114 }).total, null)
})

test('payment continuation requires a pending order and an eligible payment state', () => {
  assert.equal(orderReceipt(online).canContinuePayment, true)
  for (const paymentStatus of ['initiating', 'paid', 'failed', 'needs_review', null]) {
    assert.equal(orderReceipt(online, { ...online, paymentStatus }).canContinuePayment, false)
  }
  const paid = { ...online, paymentStatus: 'paid', quote: { totalPiasters: 0 } }
  assert.match(orderReceipt(online, paid).paymentNote, /payment is confirmed/)
  assert.equal(orderReceipt(online, paid).total, 'EGP 164')
  assert.equal(orderReceipt(online, { ...paid, id: 'different-order' }).canContinuePayment, true)
  assert.equal(orderReceipt(online, { ...online, status: 'cancelled' }).canContinuePayment, false)
})

test('failed payment retry and test labeling require authoritative matching order state', () => {
  const failed = { ...online, paymentStatus: 'failed' }
  assert.equal(orderReceipt(failed).canContinuePayment, false)
  assert.equal(orderReceipt({ ...failed, paymentCanResume: true }).canContinuePayment, true)
  assert.match(orderReceipt({ ...failed, paymentCanResume: true }).paymentNote, /try it again/)
  assert.equal(orderReceipt({ ...failed, status: 'cancelled', paymentCanResume: true }).canContinuePayment, false)
  assert.equal(orderReceipt(failed, { ...failed, id: 'other', paymentCanResume: true }).canContinuePayment, false)
  assert.equal(orderReceipt({ ...online, paymentMode: 'simulation' }).paymentLabel, 'Online payment (test)')
  assert.equal(orderReceipt({ ...online, paymentMode: 'test' }, null, 'ar').paymentLabel, 'الدفع الإلكتروني (تجريبي)')
  assert.equal(orderReceipt({ ...online, paymentMode: 'live' }).paymentLabel, 'Online payment')
})

test('ready payment is not resumable when the server explicitly says no', () => {
  assert.equal(orderReceipt({ ...online, paymentStatus: 'ready' }).canContinuePayment, true)
  assert.equal(orderReceipt({ ...online, paymentStatus: 'ready', paymentCanResume: false }).canContinuePayment, false)
  assert.equal(orderReceipt({ ...online, paymentStatus: 'ready', paymentCanResume: true }).canContinuePayment, true)
})

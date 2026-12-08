import test from 'node:test'
import assert from 'node:assert/strict'
import { showAdminSettlements } from './admin-settlements.js'
import { sellerBostaLocationPanel, showAdminSellerBosta } from './admin-seller-bosta.js'
import { shipmentAllocationPanel } from './admin-shipment-allocation.js'

class FakeElement {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.textContent = ''
    this.disabled = false
    this.value = ''
    this.checked = false
    this.attributes = {}
  }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = nodes }
  setAttribute(name, value) { this.attributes[name] = value }
}

function documentFixture(t) {
  const previous = globalThis.document
  globalThis.document = { createElement: tag => new FakeElement(tag) }
  t.after(() => { globalThis.document = previous })
  return { container: new FakeElement('main'), error: new FakeElement('p'), isCurrent: () => true }
}
const find = (node, predicate) => predicate(node) ? node
  : node.children.map(child => typeof child === 'object' && find(child, predicate)).find(Boolean)
const text = (node, name) => find(node, item => item.textContent === name)
const input = (node, name) => find(node, item => item.name === name)
const check = node => find(node, item => item.type === 'checkbox')
const event = { preventDefault() {} }
const fulfillmentId = 'c5db7ca2-6dd8-4efb-9657-b2242af851a7'
const payoutId = 'ca0bc82b-730c-4779-aa8f-215d90b516ef'
const revision = 'df3a0513-183c-453d-8462-d1fe065f24c4'
const live = { mode: 'live', configured: true, canReconcile: true, holdDays: 30 }
const settlementPath = '/api/admin/settlements'
const bookedPath = '/api/admin/seller-bosta-bookings'
const prepared = {
  id: payoutId, fulfillmentId, revision, currency: 'EGP', amountPiasters: 123456,
  orderId: 'ORDER-TEST', sellerId: 'SELLER-TEST', status: 'prepared', settlementReviewRequired: false,
  collectionReference: 'COLLECTION/TEST', walletPhone: 'UNEXPECTED SECRET',
}

test('preparation records reviewed cents and a COD reference without transferring money', async t => {
  const context = documentFixture(t)
  let payouts = []
  const writes = []
  const request = async (path, options) => {
    assert.equal(path, settlementPath)
    if (options) {
      writes.push(JSON.parse(options.body))
      payouts = [prepared]
    }
    return { settings: live, payouts }
  }
  await showAdminSettlements({ request, ...context })
  const form = find(context.container, node => node.className === 'settlements-form')
  input(form, 'fulfillmentId').value = fulfillmentId
  input(form, 'amount').value = '١٬٢٣٤٫٥٦'
  input(form, 'collectionReference').value = ' COLLECTION/TEST '
  await form.onsubmit(event)
  assert.deepEqual(writes, [{ fulfillmentId, amountPiasters: 123456, collectionReference: 'COLLECTION/TEST' }])
  assert.equal(text(context.container, 'Send live settlement').disabled, true)
  assert.equal(text(context.container, 'UNEXPECTED SECRET'), undefined)
})

test('sending requires explicit confirmation and uses the reviewed revision and cents once', async t => {
  const context = documentFixture(t)
  let payouts = [prepared]
  const writes = []
  const request = async (path, options) => {
    if (options) {
      writes.push([path, JSON.parse(options.body)])
      payouts = [{ ...prepared, status: 'pending' }]
    }
    return { settings: live, payouts }
  }
  await showAdminSettlements({ request, ...context })
  const form = find(context.container, node => node.className === 'settlements-send')
  await form.onsubmit(event)
  assert.deepEqual(writes, [])
  check(form).checked = true
  check(form).onchange()
  assert.equal(text(form, 'Send live settlement').disabled, false)
  await Promise.all([form.onsubmit(event), form.onsubmit(event)])
  assert.deepEqual(writes, [[settlementPath + '/' + payoutId + '/send', {
    confirmed: true, amountPiasters: 123456, revision,
  }]])
  assert.ok(text(context.container, 'Pending with provider'))
  assert.equal(text(context.container, 'Send live settlement'), undefined)
})

test('an uncertain send refreshes the ledger without sending a second request', async t => {
  const context = documentFixture(t)
  const calls = []
  const request = async (path, options) => {
    calls.push(path)
    if (options) throw Error('Ignored provider payload')
    return { settings: live, payouts: [prepared] }
  }
  await showAdminSettlements({ request, ...context })
  const form = find(context.container, node => node.className === 'settlements-send')
  check(form).checked = true
  await form.onsubmit(event)
  assert.deepEqual(calls, [settlementPath, settlementPath + '/' + payoutId + '/send', settlementPath])
  assert.equal(text(context.container, 'Send live settlement').disabled, true)
  assert.ok(text(context.container, 'The transfer outcome could not be confirmed. Review the refreshed ledger before taking another action.'))
})

test('disabled sending exposes only in-progress provider inquiries when configured', async t => {
  const context = documentFixture(t)
  const writes = []
  const request = async (path, options) => {
    if (options) writes.push([path, options])
    return { settings: { ...live, mode: 'disabled', configured: false }, payouts: [prepared, {
      ...prepared, id: fulfillmentId, status: 'review', settlementReviewRequired: true,
    }] }
  }
  await showAdminSettlements({ request, ...context })
  assert.equal(text(context.container, 'Prepare settlement'), undefined)
  assert.equal(text(context.container, 'Send live settlement'), undefined)
  assert.ok(text(context.container, 'A return requires finance review.'))
  await text(context.container, 'Check provider status').onclick()
  assert.deepEqual(writes, [[settlementPath + '/' + fulfillmentId + '/reconcile', { method: 'POST' }]])
})

test('a seller pickup location loads lazily and requires verification after the ID is edited', async t => {
  const context = documentFixture(t)
  const calls = []
  const request = async (path, options) => {
    calls.push([path, options])
    return { location: options ? { businessLocationId: 'NEW-LOCATION', verifiedAt: '2026-11-30T12:00:00Z' } : null }
  }
  const panel = sellerBostaLocationPanel({ sellerId: 'seller/test', request, isCurrent: context.isCurrent })
  await panel.ontoggle()
  assert.deepEqual(calls, [])
  panel.open = true
  await panel.ontoggle()
  const form = find(panel, node => node.tag === 'form')
  const location = input(form, 'businessLocationId')
  const verified = check(form)
  verified.checked = true
  location.value = 'NEW-LOCATION'
  location.oninput()
  await form.onsubmit(event)
  assert.equal(calls.length, 1)
  assert.equal(verified.checked, false)
  verified.checked = true
  await form.onsubmit(event)
  assert.deepEqual(calls, [
    ['/api/admin/sellers/seller%2Ftest/bosta-location', undefined],
    ['/api/admin/sellers/seller%2Ftest/bosta-location', {
      method: 'PUT', body: JSON.stringify({ businessLocationId: 'NEW-LOCATION', verifiedWithBosta: true }),
    }],
  ])
  assert.ok(text(panel, 'Verified pickup location saved.'))
})

test('Bosta reconciliation records a confirmed result without creating a booking', async t => {
  const context = documentFixture(t)
  let state = 'needs_review'
  const writes = []
  const request = async (path, options) => {
    if (options) {
      writes.push([path, options])
      state = 'booked'
    }
    return { bookings: [{ fulfillmentId, orderId: 'ORDER-TEST', sellerId: 'SELLER-TEST', state, mode: 'live' }] }
  }
  await showAdminSellerBosta({ request, ...context })
  const form = find(context.container, node => node.tag === 'form')
  const outcome = input(form, 'outcome')
  const tracking = input(form, 'trackingNumber')
  outcome.value = 'booked'
  outcome.onchange()
  check(form).checked = true
  await form.onsubmit(event)
  assert.deepEqual(writes, [])
  tracking.value = 'BOSTA-TEST'
  tracking.oninput()
  assert.equal(check(form).checked, false)
  check(form).checked = true
  await form.onsubmit(event)
  assert.deepEqual(writes, [[bookedPath + '/' + fulfillmentId + '/reconcile', {
    method: 'PATCH', body: JSON.stringify({ outcome: 'booked', checkedBosta: true, trackingNumber: 'BOSTA-TEST' }),
  }]])
  assert.equal(text(context.container, 'Save Bosta reconciliation'), undefined)
})

test('booked seller shipments require separate Bosta confirmation for handoff and delivery', async t => {
  const context = documentFixture(t)
  let fulfillmentStatus = 'pending'
  const writes = []
  const request = async (path, options) => {
    if (options) {
      writes.push([path, options])
      fulfillmentStatus = JSON.parse(options.body).status
    }
    return { bookings: [{
      fulfillmentId, state: 'booked', mode: 'live', trackingNumber: 'BOSTA-TEST', orderStatus: 'confirmed', fulfillmentStatus,
    }] }
  }
  await showAdminSellerBosta({ request, ...context })
  const handoff = find(context.container, node => node.tag === 'form')
  assert.ok(text(context.container, 'Shipment: Awaiting handoff'))
  assert.equal(text(handoff, 'Record verified handoff').disabled, true)
  assert.equal(text(context.container, 'Record verified delivery'), undefined)
  await handoff.onsubmit(event)
  assert.deepEqual(writes, [])
  check(handoff).checked = true
  await Promise.all([handoff.onsubmit(event), handoff.onsubmit(event)])
  const delivery = find(context.container, node => node.tag === 'form')
  assert.ok(text(context.container, 'Shipment: Shipped'))
  assert.equal(text(delivery, 'Record verified delivery').disabled, true)
  await delivery.onsubmit(event)
  assert.equal(writes.length, 1)
  check(delivery).checked = true
  await delivery.onsubmit(event)
  assert.deepEqual(writes, ['shipped', 'delivered'].map(status => [bookedPath + '/' + fulfillmentId + '/status', {
    method: 'POST', body: JSON.stringify({ status, checkedBosta: true }),
  }]))
  assert.ok(text(context.container, 'Shipment: Delivered'))
  assert.equal(find(context.container, node => node.tag === 'form'), undefined)
})

test('untracked, cancelled and non-live bookings cannot expose shipment confirmation', async t => {
  const context = documentFixture(t)
  const booked = { fulfillmentId, state: 'booked', mode: 'live', trackingNumber: 'BOSTA-TEST', orderStatus: 'confirmed', fulfillmentStatus: 'pending' }
  const request = async (path, options) => {
    assert.equal(path, bookedPath)
    assert.equal(options, undefined)
    return { bookings: [
      { ...booked, trackingNumber: null },
      { ...booked, orderStatus: 'cancelled' },
      { ...booked, mode: 'test' },
    ] }
  }
  await showAdminSellerBosta({ request, ...context })
  assert.equal(find(context.container, node => node.tag === 'form'), undefined)
})

test('seller tracking inquiry consumes the bounded refresh endpoint without manual attestation', async t => {
  const context = documentFixture(t)
  const calls = []
  const request = async (path, options) => {
    calls.push([path, options])
    if (options) return { outcome: 'deferred' }
    return { trackingEnabled: true, bookings: [{
      fulfillmentId, state: 'booked', mode: 'live', trackingNumber: 'BOSTA-TEST', orderStatus: 'confirmed', fulfillmentStatus: 'pending',
      tracking: { result: 'rate_limited', nextAttemptAt: '2026-12-01T10:00:00Z' },
    }] }
  }
  await showAdminSellerBosta({ request, ...context })
  await text(context.container, 'Check shipment with Bosta').onclick()
  assert.deepEqual(calls, [
    [bookedPath, undefined], [bookedPath + '/' + fulfillmentId + '/sync', { method: 'POST' }], [bookedPath, undefined],
  ])
  assert.ok(text(context.container, 'No inquiry ran. Check the latest results and retry time.'))
  assert.ok(text(context.container, 'Tracking update: Bosta requested a pause in inquiries'))
})

test('Site Admin reviews the exact allocation total and separately verifies platform handoff', async t => {
  const context = documentFixture(t)
  const platformShipment = { status: 'pending', carrier: 'Manual carrier', trackingNumber: 'PLATFORM-TEST' }
  const order = { id: 'TEST-ORDER', status: 'confirmed', platformShipment }
  const endpoint = '/api/admin/orders/' + order.id
  const allocation = {
    orderId: order.id, status: 'confirmed', paymentMethod: 'cash_on_delivery', productionCheckout: false,
    totalPiasters: 8500, review: null,
    allocations: [
      { sellerId: 'seller', totalPiasters: 4500, merchandisePiasters: 3500, deliveryPiasters: 1000 },
      { sellerId: null, totalPiasters: 4000, merchandisePiasters: 3000, deliveryPiasters: 1000 },
    ],
  }
  const calls = []
  const request = async (path, options) => {
    if (options) calls.push([path, options])
    if (path.endsWith('/shipment-allocations')) return allocation
    if (path.endsWith('/shipment-allocation-review')) return { ...allocation, review: { policy: 'platform_collects_per_shipment' } }
    if (path.endsWith('/platform-fulfillment')) {
      if (options) platformShipment.status = JSON.parse(options.body).status
      return { platformShipment, trackingEnabled: false }
    }
    throw Error('Unexpected request')
  }
  const panel = shipmentAllocationPanel({ order, sellers: [{ id: 'seller', name: 'TEST SELLER' }], request, isCurrent: context.isCurrent })
  panel.open = true
  await panel.ontoggle()
  const review = find(panel, node => node.tag === 'form')
  await review.onsubmit(event)
  assert.deepEqual(calls, [])
  check(review).checked = true
  await review.onsubmit(event)
  assert.ok(text(panel, 'Shipment allocations recorded as reviewed.'))
  const shipment = find(panel, node => node !== panel && node.tag === 'details')
  shipment.open = true
  await shipment.ontoggle()
  const handoff = find(shipment, node => node.tag === 'form')
  await handoff.onsubmit(event)
  assert.equal(calls.length, 1)
  check(handoff).checked = true
  await handoff.onsubmit(event)
  assert.deepEqual(calls, [
    [endpoint + '/shipment-allocation-review', { method: 'POST', body: JSON.stringify({ checkedAllocation: true, expectedTotalPiasters: 8500, policy: 'platform_collects_per_shipment' }) }],
    [endpoint + '/platform-fulfillment', { method: 'PATCH', body: JSON.stringify({ status: 'shipped', checkedCarrier: true }) }],
  ])
  assert.ok(text(shipment, 'Shipment: Shipped'))
})

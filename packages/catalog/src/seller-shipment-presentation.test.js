import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sellerShipmentPresentation } from './seller-shipment-presentation.js'

const trackingUrl = 'https://courier.example.test/track/EXAMPLE'

test('clearly labels simulated seller shipments and suppresses their tracking links', () => {
  const shipment = { status: 'shipped', courierMode: 'test', courierBookingStatus: 'simulated', trackingUrl }
  assert.deepEqual(sellerShipmentPresentation(shipment), {
    statusLabel: 'Shipped',
    testLabel: 'Test shipment',
    bookingLabel: null,
    trackingUrl: null,
  })
  assert.equal(sellerShipmentPresentation(shipment, 'ar').testLabel, 'شحنة تجريبية')
})

test('a live courier booking does not imply the package was handed off', () => {
  const shipment = { status: 'pending', courierMode: 'live', courierBookingStatus: 'booked', trackingUrl }
  assert.deepEqual(sellerShipmentPresentation(shipment), {
    statusLabel: 'Preparing',
    testLabel: null,
    bookingLabel: 'Courier booked. Awaiting handoff.',
    trackingUrl,
  })
  assert.equal(sellerShipmentPresentation(shipment, 'ar').statusLabel, 'قيد التجهيز')
  assert.equal(sellerShipmentPresentation({ ...shipment, status: 'shipped' }).bookingLabel, null)
  assert.equal(sellerShipmentPresentation({ ...shipment, courierBookingStatus: 'needs_review' }).bookingLabel, null)
})

test('keeps safe manual and legacy shipment links and handles unknown statuses', () => {
  const manual = { status: 'delivered', courierMode: 'manual', trackingUrl }
  assert.equal(sellerShipmentPresentation(manual).trackingUrl, trackingUrl)
  assert.equal(sellerShipmentPresentation(manual, 'ar').statusLabel, 'تم التوصيل')
  assert.equal(sellerShipmentPresentation({ status: 'cancelled', trackingUrl }).statusLabel, 'Cancelled')
  assert.equal(sellerShipmentPresentation({ status: 'cancelled', trackingUrl }).trackingUrl, trackingUrl)
  assert.equal(sellerShipmentPresentation({ trackingUrl: 'http://courier.example.test' }).trackingUrl, null)
  assert.equal(sellerShipmentPresentation({ status: 'constructor' }).statusLabel, 'Status unavailable')
  assert.equal(sellerShipmentPresentation(undefined, 'ar').statusLabel, 'الحالة غير متاحة')
})

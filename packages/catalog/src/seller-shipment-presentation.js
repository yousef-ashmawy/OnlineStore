import { safeTrackingUrl } from './tracking-url.js'

const shipmentStatuses = new Map([
  ['pending', ['Preparing', 'قيد التجهيز']],
  ['shipped', ['Shipped', 'تم الشحن']],
  ['delivered', ['Delivered', 'تم التوصيل']],
  ['cancelled', ['Cancelled', 'ملغاة']],
])

export function sellerShipmentPresentation(shipment, language = 'en') {
  const locale = language === 'ar' ? 1 : 0
  const status = shipment?.status
  const isTest = shipment?.courierMode === 'test'
  const awaitingHandoff = status === 'pending' && shipment?.courierMode === 'live' && shipment.courierBookingStatus === 'booked'
  const statusLabels = shipmentStatuses.get(status) ?? ['Status unavailable', 'الحالة غير متاحة']

  return {
    statusLabel: statusLabels[locale],
    testLabel: isTest ? ['Test shipment', 'شحنة تجريبية'][locale] : null,
    bookingLabel: awaitingHandoff
      ? ['Courier booked. Awaiting handoff.', 'تم حجز شركة الشحن. بانتظار تسليم الشحنة إليها.'][locale]
      : null,
    trackingUrl: isTest ? null : safeTrackingUrl(shipment?.trackingUrl),
  }
}

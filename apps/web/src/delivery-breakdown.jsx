import React from 'react'
import { formatEgyptPrice } from '@noor/catalog'

export function DeliveryBreakdown({ shipments, language }) {
  if (!Array.isArray(shipments) || !shipments.length) return null
  const label = language === 'ar' ? 'تكلفة توصيل كل بائع' : 'Delivery by seller'
  return <section className="delivery-breakdown" aria-label={label}>
    <strong>{label}</strong>
    <dl>{shipments.map(shipment => <div key={shipment.seller?.id ?? 'platform'}>
      <dt><bdi>{shipment.seller?.name ?? (language === 'ar' ? 'زنقيلا' : 'Zanqela')}</bdi></dt>
      <dd>{formatEgyptPrice(shipment.feePiasters / 100, language)}</dd>
    </div>)}</dl>
  </section>
}

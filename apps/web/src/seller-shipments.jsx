import React from 'react'
import { sellerShipmentPresentation } from '@noor/catalog'

export function PlatformShipment({ shipment, language }) {
  if (!shipment) return null
  const arabic = language === 'ar'
  const label = arabic ? 'توصيل زنقيلا' : 'Zanqela delivery'
  const { statusLabel, testLabel, bookingLabel, trackingUrl } = sellerShipmentPresentation(shipment, language)
  const reference = [shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ')
  return <section className="seller-shipments" aria-label={label}>
    <h4>{label}</h4>
    <div className="seller-shipment-status">
      <span>{statusLabel}</span>{testLabel && <span className="seller-shipment-test">{testLabel}</span>}
    </div>
    {bookingLabel && <p>{bookingLabel}</p>}
    {reference && <p><bdi>{reference}</bdi></p>}
    {trackingUrl && <a href={trackingUrl} target="_blank" rel="noreferrer noopener">{arabic ? 'تتبع الشحنة' : 'Track delivery'}</a>}
  </section>
}

export function SellerShipments({ shipments, language }) {
  if (!Array.isArray(shipments) || !shipments.length) return null
  const text = (english, arabic) => language === 'ar' ? arabic : english
  return <section className="seller-shipments" aria-label={text('Seller shipments', 'شحنات البائعين')}>
    <h4>{text('Seller shipments', 'شحنات البائعين')}</h4>
    <ul className="seller-shipment-list">{shipments.map(shipment => {
      const { statusLabel, testLabel, bookingLabel, trackingUrl } = sellerShipmentPresentation(shipment, language)
      const trackingReference = [shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ')
      return <li key={shipment.seller.id}>
        <strong><bdi>{shipment.seller.name}</bdi></strong>
        <div className="seller-shipment-status">
          <span>{statusLabel}</span>
          {testLabel && <span className="seller-shipment-test">{testLabel}</span>}
        </div>
        {bookingLabel && <small>{bookingLabel}</small>}
        <ul>{shipment.items.map(item => <li key={item.productId}>{(language === 'ar' && item.nameAr) || item.name} × {item.quantity}</li>)}</ul>
        {trackingReference && <small><bdi>{trackingReference}</bdi></small>}
        {trackingUrl && <a href={trackingUrl} target="_blank" rel="noreferrer noopener">{text('Track delivery', 'تتبع الشحنة')}</a>}
      </li>
    })}</ul>
  </section>
}

import { trackingInquiryNotice, trackingSummary } from './admin-seller-bosta.js'

const policy = 'platform_collects_per_shipment'
const money = new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP' })
const amount = piasters => money.format(piasters / 100)
const activeOrder = order => ['confirmed', 'shipped'].includes(order.status)

function node(tag, value = '', className = '') {
  const element = document.createElement(tag)
  element.textContent = value
  if (className) element.className = className
  return element
}

function verifiedAction(label, action, callback) {
  const form = node('form', '', 'seller-bosta-form')
  const confirmation = node('label', '', 'settlements-checkbox')
  const checked = node('input')
  checked.type = 'checkbox'
  checked.required = true
  confirmation.append(checked, ' ' + label)
  const submit = node('button', action)
  submit.disabled = true
  submit.type = 'submit'
  const feedback = node('p')
  feedback.setAttribute('role', 'status')
  let busy = false
  checked.onchange = () => { submit.disabled = busy || !checked.checked }
  form.onsubmit = async event => {
    event.preventDefault()
    if (busy || !checked.checked) return
    busy = true
    submit.disabled = true
    feedback.textContent = 'Saving…'
    try { await callback() }
    catch {
      feedback.textContent = 'Could not save this update. Refresh the order and verify the information again.'
      checked.checked = false
    }
    finally { busy = false; checked.onchange() }
  }
  form.append(confirmation, submit, feedback)
  return form
}

function asyncDetails(title, isCurrent, loadDetails) {
  const details = node('details', '', 'seller-bosta-location')
  const body = node('div')
  details.append(node('summary', title), body)
  let loading = false
  let loaded = false
  const load = async (notice = '') => {
    if (!details.open || loading || !isCurrent()) return
    loading = true
    loaded = false
    body.replaceChildren(node('p', 'Checking order details…'))
    try {
      await loadDetails(body, load, notice)
      loaded = true
    } catch {
      if (isCurrent()) {
        const warning = node('p', 'Could not load these shipment details. Close and reopen to retry.')
        warning.setAttribute('role', 'alert')
        body.replaceChildren(warning)
      }
    } finally { loading = false }
  }
  details.ontoggle = () => { if (!loaded) return load() }
  return details
}

export function platformShipmentPanel({ order, request, isCurrent, allocation = null, platformForms = {} }) {
  const path = '/api/admin/orders/' + encodeURIComponent(order.id) + '/platform-fulfillment'
  const mixed = Boolean(order.platformShipment)
  return asyncDetails(mixed ? 'Platform shipment' : 'Bosta tracking updates', isCurrent, async (body, load, notice) => {
    const result = await request(path)
    if (!isCurrent()) return
    const shipment = result?.platformShipment
    const section = node('section')
    if (notice) {
      const feedback = node('p', notice)
      feedback.setAttribute('role', 'status')
      section.append(feedback)
    }
    if (shipment) {
      const state = { pending: 'Awaiting handoff', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' }
      section.append(node('p', 'Shipment: ' + (state[shipment.status] || 'Status unavailable')))
      const trackingReference = [shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ')
      if (trackingReference) section.append(node('p', trackingReference))
    }
    section.append(node('p', result?.trackingEnabled ? 'Automatic Bosta tracking is enabled.' : 'Automatic Bosta tracking is disabled.'))
    const syncStatus = trackingSummary(result?.tracking)
    if (syncStatus) section.append(syncStatus)

    const bookingState = shipment?.courierBookingStatus ?? order.bostaBooking?.state
    const canProgress = shipment ? ['pending', 'shipped'].includes(shipment.status) : !mixed
    if (result?.trackingEnabled && bookingState === 'booked' && activeOrder(order) && canProgress) {
      const sync = node('button', 'Check platform shipment with Bosta')
      sync.type = 'button'
      const feedback = node('p')
      feedback.setAttribute('role', 'status')
      sync.onclick = async () => {
        if (sync.disabled || !isCurrent()) return
        sync.disabled = true
        feedback.textContent = 'Checking Bosta…'
        try {
          const updated = await request(path + '/sync', { method: 'POST' })
          if (isCurrent()) await load(trackingInquiryNotice(updated))
        } catch { if (isCurrent()) feedback.textContent = 'Could not check the shipment. Review the current booking or verify it in the Bosta portal.' }
        finally { if (isCurrent()) sync.disabled = false }
      }
      const refresh = node('button', 'Refresh platform tracking')
      refresh.type = 'button'
      refresh.onclick = () => load()
      section.append(sync, refresh, feedback)
    }

    if (shipment && bookingState && ['submitting', 'needs_review'].includes(bookingState) && platformForms.reconcile) {
      section.append(platformForms.reconcile())
    } else if (shipment?.status === 'pending' && allocation?.review?.policy === policy && !bookingState && !shipment.trackingNumber && activeOrder(order)) {
      if (platformForms.manual) section.append(platformForms.manual())
      const canPay = allocation.paymentMethod === 'cash_on_delivery' ||
        (order.paymentMethod === 'paymob' && order.paymentMode === 'live' && order.paymentStatus === 'paid')
      if (allocation.productionCheckout === true && canPay && platformForms.book) section.append(platformForms.book())
    }
    if (shipment?.trackingNumber && (!bookingState || bookingState === 'booked') && activeOrder(order) && canProgress) {
      const next = shipment.status === 'pending' ? 'shipped' : 'delivered'
      section.append(verifiedAction(
        next === 'shipped' ? 'I verified handoff of the platform shipment with its carrier.' : 'I verified delivery of the platform shipment with its carrier.',
        next === 'shipped' ? 'Record verified platform handoff' : 'Record verified platform delivery',
        async () => {
          if (!isCurrent()) return
          await request(path, { method: 'PATCH', body: JSON.stringify({ status: next, checkedCarrier: true }) })
          if (isCurrent()) await load()
        },
      ))
    }
    body.replaceChildren(section)
  })
}

export function shipmentAllocationPanel({ order, sellers, request, isCurrent, platformForms }) {
  const path = '/api/admin/orders/' + encodeURIComponent(order.id)
  return asyncDetails('Shipment allocation and review', isCurrent, async body => {
    async function render(result) {
      if (!isCurrent()) return
      const entries = result?.allocations
      if (result?.orderId !== order.id || !Array.isArray(entries) || !entries.length ||
          !Number.isSafeInteger(result.totalPiasters) ||
          entries.some(entry => !['merchandisePiasters', 'deliveryPiasters', 'totalPiasters'].every(key => Number.isSafeInteger(entry?.[key]) && entry[key] >= 0) ||
            entry.totalPiasters !== entry.merchandisePiasters + entry.deliveryPiasters) ||
          entries.reduce((sum, entry) => sum + entry.totalPiasters, 0) !== result.totalPiasters) {
        throw Error('Invalid shipment allocation.')
      }
      const rows = node('ul')
      for (const entry of entries) {
        const name = entry.sellerId ? sellers.find(seller => seller.id === entry.sellerId)?.name ?? entry.sellerId : 'Zanqela'
        rows.append(node('li', name + ': ' + amount(entry.totalPiasters) +
          ' · Items ' + amount(entry.merchandisePiasters) + ' · Delivery ' + amount(entry.deliveryPiasters)))
      }
      body.replaceChildren(node('p', 'Order total: ' + amount(result.totalPiasters)), rows)
      if (result.paymentMethod === 'paymob') body.append(node('p', 'For prepaid courier booking, confirm a verified live Paymob payment. The courier then collects zero on delivery.'))
      if (result.review?.policy === policy) body.append(node('p', 'Shipment allocations recorded as reviewed.'))
      else if (result.status !== 'cancelled') body.append(verifiedAction(
        'I verified these shipment amounts against the order total and confirmed platform collection by shipment.',
        'Record allocation review',
        async () => {
          if (!isCurrent()) return
          const saved = await request(path + '/shipment-allocation-review', {
            method: 'POST', body: JSON.stringify({ checkedAllocation: true, expectedTotalPiasters: result.totalPiasters, policy }),
          })
          if (isCurrent()) await render(saved)
        },
      ))
      if (order.platformShipment) body.append(platformShipmentPanel({ order, request, isCurrent, allocation: result, platformForms }))
    }
    await render(await request(path + '/shipment-allocations'))
  })
}

const bookingsEndpoint = '/api/admin/seller-bosta-bookings'
const locationId = /^[A-Za-z0-9_-]{1,120}$/
const bookingStates = new Map([
  ['submitting', 'Submitting'],
  ['needs_review', 'Needs review'],
  ['booked', 'Booked'],
  ['not_booked', 'No booking found'],
])
const fulfillmentLabels = new Map([
  ['pending', 'Awaiting handoff'],
  ['shipped', 'Shipped'],
  ['delivered', 'Delivered'],
  ['cancelled', 'Cancelled'],
])
const trackingResults = new Map([
  ['checking', 'Checking Bosta'],
  ['checked', 'Verified with Bosta'],
  ['attention', 'Bosta reported an exception or an operational hold'],
  ['unknown_state', 'Bosta reported an unfamiliar state'],
  ['stale', 'Bosta returned an older or conflicting update'],
  ['unavailable', 'Bosta inquiry unavailable'],
  ['unverified', 'Bosta shipment could not be matched'],
  ['rate_limited', 'Bosta requested a pause in inquiries'],
  ['unauthorized', 'Bosta rejected the tracking credentials'],
])
const confirmedSteps = new Map([
  ['pending', {
    status: 'shipped',
    check: 'I verified in Bosta that the courier received this parcel.',
    action: 'Record verified handoff',
    notice: 'Verified handoff recorded. You can update the overall order in Orders.',
  }],
  ['shipped', {
    status: 'delivered',
    check: 'I verified in Bosta that this parcel was delivered.',
    action: 'Record verified delivery',
    notice: 'Verified delivery recorded. You can update the overall order in Orders.',
  }],
])

function node(tag, value = '', className = '') {
  const element = document.createElement(tag)
  element.textContent = value
  if (className) element.className = className
  return element
}

function status(value, alert = false) {
  const element = node('p', value)
  element.setAttribute('role', alert ? 'alert' : 'status')
  return element
}

function button(value, type = 'button') {
  const element = node('button', value)
  element.type = type
  return element
}

function checkbox(value) {
  const label = node('label', '', 'settlements-checkbox')
  const input = node('input')
  input.type = 'checkbox'
  input.required = true
  label.append(input, ' ' + value)
  return { label, input }
}

export function trackingSummary(tracking) {
  if (!tracking) return null
  const summary = node('div')
  const label = trackingResults.get(tracking.result)
  if (label) summary.append(node('p', 'Tracking update: ' + label))
  for (const [label, value] of [
    ['Last inquiry', tracking.lastAttemptAt],
    ['Last verified update', tracking.lastSyncedAt],
    ['Next eligible inquiry', tracking.nextAttemptAt],
  ]) {
    if (typeof value === 'string' && Number.isFinite(Date.parse(value))) summary.append(node('p', label + ': ' + new Date(value).toLocaleString()))
  }
  return summary
}

export function trackingInquiryNotice(updated) {
  return updated?.outcome === 'synced' ? 'Bosta inquiry finished. See the latest result below.'
    : 'No inquiry ran. Check the latest results and retry time.'
}

export function sellerBostaLocationPanel({ sellerId, request, isCurrent }) {
  const path = '/api/admin/sellers/' + encodeURIComponent(sellerId) + '/bosta-location'
  const disclosure = node('details', '', 'seller-bosta-location')
  const body = node('div')
  disclosure.append(node('summary', 'Bosta pickup location'), body)
  let loading = false
  let loaded = false
  let saving = false

  function render(location, saved = false) {
    if (location !== null && (!location || !locationId.test(location.businessLocationId ?? '') ||
        typeof location.verifiedAt !== 'string' || !Number.isFinite(Date.parse(location.verifiedAt)))) {
      throw Error('Invalid Bosta location response.')
    }

    const form = node('form', '', 'seller-bosta-form')
    const label = node('label', 'Bosta business location ID')
    const input = node('input')
    input.name = 'businessLocationId'
    input.required = true
    input.maxLength = 120
    input.autocomplete = 'off'
    input.value = location?.businessLocationId ?? ''
    label.append(input)
    const verified = checkbox('I verified this pickup location for the seller in the Bosta portal.')
    const submit = button('Save verified location', 'submit')
    const state = status(saved ? 'Verified pickup location saved.' : '')
    const warning = status('', true)
    const updateButton = () => { submit.disabled = saving || !verified.input.checked || !locationId.test(input.value.trim()) }
    updateButton()
    verified.input.onchange = updateButton
    input.oninput = () => { verified.input.checked = false; updateButton() }
    form.append(label, verified.label, submit, state, warning)
    form.onsubmit = async event => {
      event.preventDefault()
      const businessLocationId = input.value.trim()
      if (saving || !disclosure.open || !isCurrent() || !verified.input.checked || !locationId.test(businessLocationId)) return
      saving = true
      updateButton()
      warning.textContent = ''
      state.textContent = 'Saving verified pickup location…'
      try {
        const result = await request(path, { method: 'PUT', body: JSON.stringify({ businessLocationId, verifiedWithBosta: true }) })
        if (isCurrent()) {
          saving = false
          render(result?.location, true)
        }
      } catch {
        if (!isCurrent()) return
        state.textContent = ''
        warning.textContent = 'Could not save the location. Check the ID and resolve any outstanding courier bookings.'
      } finally {
        saving = false
        if (isCurrent()) updateButton()
      }
    }
    body.replaceChildren(node('p', location
      ? 'Verified in Bosta on ' + new Date(location.verifiedAt).toLocaleString()
      : 'No verified pickup location is recorded for this seller.'), form)
  }

  async function load() {
    if (loading || !isCurrent() || !disclosure.open) return
    loading = true
    body.replaceChildren(status('Loading pickup location…'))
    try {
      const result = await request(path)
      if (!isCurrent()) return
      render(result?.location)
      loaded = true
    } catch {
      if (!isCurrent()) return
      const retry = button('Retry pickup location')
      retry.onclick = load
      body.replaceChildren(status('Could not load the pickup location.', true), retry)
    } finally { loading = false }
  }

  disclosure.ontoggle = () => { if (!loaded) return load() }
  return disclosure
}

export async function showAdminSellerBosta({ request, container, error, isCurrent, notice = '' }) {
  if (!isCurrent()) return
  error.textContent = ''
  container.replaceChildren(node('h2', 'Seller courier bookings'), status('Loading seller courier bookings…'))
  const reload = nextNotice => showAdminSellerBosta({ request, container, error, isCurrent, notice: nextNotice })
  try {
    const result = await request(bookingsEndpoint)
    if (!isCurrent()) return
    if (!Array.isArray(result?.bookings)) throw Error('Invalid Bosta booking response.')
    let writing = false
    const header = node('div', '', 'settlements-header')
    const refresh = button('Refresh bookings')
    refresh.onclick = () => { if (!writing) return reload() }
    header.append(node('h2', 'Seller courier bookings'), refresh)
    container.replaceChildren(header,
      node('p', result.trackingEnabled === true ? 'Automatic seller tracking is enabled.' : 'Automatic seller tracking is disabled.', 'settlements-notice'),
      node('p', 'For manual updates, check Bosta before recording a booking, handoff or delivery.'))
    async function saveBooking(path, method, payload, setButtonState, resetVerification, success, failure) {
      if (writing || !isCurrent()) return
      writing = true
      refresh.disabled = true
      setButtonState()
      error.textContent = ''
      let updated
      try {
        const options = payload === undefined ? { method } : { method, body: JSON.stringify(payload) }
        updated = await request(path, options)
      } catch {
        if (isCurrent()) {
          writing = false
          refresh.disabled = false
          resetVerification()
          error.textContent = failure
        }
        return
      }
      if (isCurrent()) await reload(typeof success === 'function' ? success(updated) : success)
    }

    if (notice) container.append(status(notice))
    if (!result.bookings.length) container.append(node('p', 'No live seller courier bookings have been recorded.'))
    for (const booking of result.bookings) {
      if (booking?.mode !== 'live' || typeof booking.fulfillmentId !== 'string' || !booking.fulfillmentId) continue
      const card = node('article', '', 'settlement-card')
      const path = bookingsEndpoint + '/' + encodeURIComponent(booking.fulfillmentId)
      card.append(node('h3', bookingStates.get(booking.state) ?? 'Status unavailable'),
        node('p', 'Fulfillment: ' + booking.fulfillmentId))
      for (const [label, value] of [['Order', booking.orderId], ['Seller', booking.sellerId], ['Tracking number', booking.trackingNumber]]) {
        if (typeof value === 'string' && value) card.append(node('p', label + ': ' + value))
      }
      if (booking.state === 'booked' && fulfillmentLabels.has(booking.fulfillmentStatus)) {
        card.append(node('p', 'Shipment: ' + fulfillmentLabels.get(booking.fulfillmentStatus)))
      }
      const state = trackingSummary(booking.tracking)
      if (state) card.append(state)
      if (result.trackingEnabled === true && booking.state === 'booked' && booking.trackingNumber &&
          ['confirmed', 'shipped'].includes(booking.orderStatus) && ['pending', 'shipped'].includes(booking.fulfillmentStatus)) {
        const sync = button('Check shipment with Bosta')
        sync.onclick = () => saveBooking(path + '/sync', 'POST', undefined,
          () => { sync.disabled = true }, () => { sync.disabled = false },
          trackingInquiryNotice,
          'Could not check the shipment. Review the current booking or verify it in the Bosta portal.')
        card.append(sync)
      }
      if (['submitting', 'needs_review'].includes(booking.state)) {
        const form = node('form', '', 'seller-bosta-form')
        const outcomeLabel = node('label', 'Outcome confirmed in Bosta')
        const outcome = node('select')
        outcome.name = 'outcome'
        outcome.required = true
        for (const [value, description] of [['', 'Choose outcome'], ['booked', 'Booked'], ['not_booked', 'No booking found']]) {
          const option = node('option', description)
          option.value = value
          outcome.append(option)
        }
        outcomeLabel.append(outcome)
        const trackingLabel = node('label', 'Bosta tracking number')
        const tracking = node('input')
        tracking.name = 'trackingNumber'
        tracking.maxLength = 120
        tracking.autocomplete = 'off'
        trackingLabel.append(tracking)
        const verified = checkbox('I confirmed the outcome for this shipment in the Bosta portal.')
        const submit = button('Save Bosta reconciliation', 'submit')
        const valid = () => outcome.value === 'not_booked' ||
          (outcome.value === 'booked' && tracking.value.trim().length > 0 && tracking.value.trim().length <= 120)
        const updateButton = () => {
          trackingLabel.hidden = outcome.value !== 'booked'
          tracking.required = outcome.value === 'booked'
          submit.disabled = writing || !verified.input.checked || !valid()
        }
        const clearVerification = () => { verified.input.checked = false; updateButton() }
        updateButton()
        verified.input.onchange = updateButton
        outcome.onchange = clearVerification
        tracking.oninput = clearVerification
        form.append(outcomeLabel, trackingLabel, verified.label, submit)
        form.onsubmit = async event => {
          event.preventDefault()
          if (!verified.input.checked || !valid()) return
          const payload = {
            outcome: outcome.value, checkedBosta: true,
            ...(outcome.value === 'booked' ? { trackingNumber: tracking.value.trim() } : {}),
          }
          await saveBooking(path + '/reconcile', 'PATCH', payload, updateButton, clearVerification,
            'Bosta reconciliation saved.', 'Could not save the reconciliation. Refresh and verify the booking in Bosta again.')
        }
        card.append(form)
      }
      const next = booking.state === 'booked' && booking.trackingNumber && ['confirmed', 'shipped'].includes(booking.orderStatus)
        ? confirmedSteps.get(booking.fulfillmentStatus)
        : null
      if (next) {
        const form = node('form', '', 'seller-bosta-form')
        const verified = checkbox(next.check)
        const submit = button(next.action, 'submit')
        const updateButton = () => { submit.disabled = writing || !verified.input.checked }
        const clearVerification = () => { verified.input.checked = false; updateButton() }
        updateButton()
        verified.input.onchange = updateButton
        form.append(verified.label, submit)
        form.onsubmit = async event => {
          event.preventDefault()
          if (!verified.input.checked) return
          await saveBooking(path + '/status', 'POST', { status: next.status, checkedBosta: true },
            updateButton, clearVerification, next.notice, 'Could not record the shipment status. Refresh and verify the parcel in Bosta again.')
        }
        card.append(form)
      }
      container.append(card)
    }
  } catch {
    if (!isCurrent()) return
    const retry = button('Retry bookings')
    retry.onclick = () => reload()
    container.replaceChildren(node('h2', 'Seller courier bookings'), status('Seller courier bookings are unavailable.', true), retry)
  }
}

const eligibilityReasons = {
  eligible: 'Eligible for a simulated entry.', already_recorded: 'A test entry has already been recorded.',
  not_delivered: 'The order and seller fulfillment must be delivered.', payment_unconfirmed: 'The order payment is not confirmed.',
  return_exists: 'A return request prevents a new test entry.', hold_period: 'The delivery holding period has not elapsed.',
  not_egypt: 'This order is not an eligible EGP order.', seller_suspended: 'The seller is suspended.',
  invalid_snapshot: 'The order snapshot cannot be used for a test entry.'
}
const text = (tag, value, className) => { const node = document.createElement(tag); node.textContent = value; if (className) node.className = className; return node }

// This screen creates local simulated records only. It never initiates a transfer.
export async function showAdminTestPayouts({ request, container, error, isCurrent, notice = '' }) {
  error.textContent = ''; container.replaceChildren()
  const loading = text('p', 'Loading test payouts…'); loading.setAttribute('role', 'status'); container.append(loading)
  try {
    const settings = await request('/api/admin/test-services')
    if (!isCurrent()) return
    if (!settings || typeof settings.payoutsEnabled !== 'boolean' || !Number.isInteger(settings.holdDays) || settings.holdDays < 0 || settings.holdDays > 365) throw Error('Test service settings are unavailable.')
    if (!settings.payoutsEnabled) {
      container.replaceChildren(text('h2', 'Test payouts'), text('p', 'Test payouts are disabled in this environment. No money is transferred.', 'test-payout-note'))
      const retry = text('button', 'Refresh'); retry.type = 'button'; retry.onclick = () => showAdminTestPayouts({ request, container, error, isCurrent }); container.append(retry); return
    }
    const result = await request('/api/admin/test-payouts')
    if (!isCurrent()) return
    if (!Array.isArray(result?.payouts)) throw Error('Test payout data is unavailable.')
    container.replaceChildren()
    container.append(text('h2', 'Test payouts'), text('p', 'Local simulation only. No money is transferred. Amounts represent gross seller items, excluding delivery and fees; they are not settlement amounts.', 'test-payout-note'))
    if (notice) { const status = text('p', notice, 'test-payout-notice'); status.setAttribute('role', 'status'); container.append(status) }
    const form = document.createElement('form'); form.className = 'test-payout-form'
    const heading = text('h3', 'Check eligibility'); const detail = text('p', 'Enter a seller fulfillment ID. Delivery must meet the local test hold period of ' + settings.holdDays + ' days; payment must be eligible and no return request may exist.')
    const label = text('label', 'Seller fulfillment ID'); const input = document.createElement('input'); input.name = 'fulfillmentId'; input.required = true; input.maxLength = 128; input.autocomplete = 'off'; label.append(input)
    const check = text('button', 'Check eligibility'); check.type = 'submit'
    const record = text('button', 'Record test payout'); record.type = 'button'; record.disabled = true
    const state = text('p', ''); state.setAttribute('role', 'status')
    form.append(heading, detail, label, check, record, state); container.append(form)
    let eligibleId = null, checkSequence = 0
    input.oninput = () => { eligibleId = null; checkSequence++; record.disabled = true; check.disabled = false; state.textContent = '' }
    form.onsubmit = async event => {
      event.preventDefault(); const id = input.value.trim(), sequence = ++checkSequence; eligibleId = null; record.disabled = true; check.disabled = true; state.textContent = 'Checking eligibility…'; error.textContent = ''
      try {
        const eligibility = await request('/api/admin/test-payout-eligibility/' + encodeURIComponent(id))
        if (!isCurrent() || sequence !== checkSequence || input.value.trim() !== id) return
        state.textContent = eligibilityReasons[eligibility?.reason] || 'Eligibility could not be determined.'
        if (eligibility?.eligible === true && eligibility.reason === 'eligible') { eligibleId = id; record.disabled = false }
      } catch (err) { if (isCurrent() && sequence === checkSequence) { state.textContent = ''; error.textContent = err.message } }
      finally { if (isCurrent() && sequence === checkSequence) check.disabled = false }
    }
    record.onclick = async () => {
      const id = eligibleId
      if (!id || input.value.trim() !== id) return
      record.disabled = true; check.disabled = true; error.textContent = ''
      try { await request('/api/admin/test-payouts', { method: 'POST', body: JSON.stringify({ fulfillmentId: id }) }); if (isCurrent()) await showAdminTestPayouts({ request, container, error, isCurrent, notice: 'Test payout entry recorded. No money was transferred.' }) }
      catch (err) { if (isCurrent()) { error.textContent = err.message; eligibleId = null; state.textContent = 'Check eligibility again before retrying.'; check.disabled = false } }
    }
    const headingList = text('h3', 'Recorded test entries'); container.append(headingList)
    if (!result.payouts.length) container.append(text('p', 'No test payout entries yet.'))
    for (const payout of result.payouts) {
      const card = document.createElement('article'); card.className = 'test-payout-card'
      const status = payout.status === 'simulated' ? 'Simulated — no transfer' : payout.status === 'held' ? 'Held — simulation' : 'Unknown'
      const amount = Number.isSafeInteger(payout.amountPiasters) ? (payout.amountPiasters / 100).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' EGP' : 'Amount unavailable'
      card.append(text('h4', status), text('p', `Gross seller items: ${amount}`), text('p', `Seller: ${payout.sellerId}`), text('p', `Order: ${payout.orderId}`), text('p', `Fulfillment: ${payout.fulfillmentId}`))
      container.append(card)
    }
  } catch (err) {
    if (!isCurrent()) return
    container.replaceChildren(text('h2', 'Test payouts'), text('p', 'Test payout information is unavailable. The test service may be disabled or unreachable; no transfer has been initiated.', 'test-payout-note'))
    const retry = text('button', 'Retry'); retry.type = 'button'; retry.onclick = () => showAdminTestPayouts({ request, container, error, isCurrent }); container.append(retry)
  }
}

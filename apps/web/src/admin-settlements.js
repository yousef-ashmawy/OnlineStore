import { parseCatalogPrice } from '@noor/catalog'

const endpoint = '/api/admin/settlements'
const states = new Map([
  ['prepared', 'Prepared'],
  ['submitting', 'Submitting'],
  ['pending', 'Pending with provider'],
  ['review', 'Provider status needs review'],
  ['succeeded', 'Completed'],
  ['failed', 'Failed'],
  ['held', 'On hold'],
])
const inquiryStates = new Set(['submitting', 'pending', 'review'])
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const collectionProof = /^[\w.\-/]{4,80}$/
const amountFormat = new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP' })
const validAmount = amount => Number.isSafeInteger(amount) && amount >= 100 && amount <= 6000000
const formatAmount = amount => validAmount(amount) ? amountFormat.format(amount / 100) : 'Amount unavailable'

function node(tag, value = '', className = '') {
  const element = document.createElement(tag)
  element.textContent = value
  if (className) element.className = className
  return element
}

function labeledInput(label, name, maxLength) {
  const wrap = node('label', label)
  const input = node('input')
  input.name = name
  input.required = true
  input.maxLength = maxLength
  input.autocomplete = 'off'
  wrap.append(input)
  return { wrap, input }
}

function action(label, type) {
  const button = node('button', label)
  button.type = type
  return button
}

export async function showAdminSettlements({ request, container, error, isCurrent, notice = '' }) {
  if (!isCurrent()) return
  error.textContent = ''
  const loading = node('p', 'Loading seller settlements…')
  loading.setAttribute('role', 'status')
  container.replaceChildren(node('h2', 'Seller settlements'), loading)
  const reload = nextNotice => showAdminSettlements({ request, container, error, isCurrent, notice: nextNotice })

  try {
    const result = await request(endpoint)
    if (!isCurrent()) return
    const { payouts, settings } = result ?? {}
    if (!Array.isArray(payouts) || !['live', 'disabled'].includes(settings?.mode) ||
        typeof settings.configured !== 'boolean' || typeof settings.canReconcile !== 'boolean') {
      throw Error('Invalid settlement response.')
    }

    const canSend = settings.mode === 'live' && settings.configured &&
      Number.isInteger(settings.holdDays) && settings.holdDays >= 1 && settings.holdDays <= 365
    let writing = false
    const refresh = action('Refresh settlements', 'button')
    refresh.onclick = () => { if (!writing) return reload() }
    const heading = node('div', '', 'settlements-header')
    heading.append(node('h2', 'Seller settlements'), refresh)
    container.replaceChildren(heading, node('p', canSend
      ? 'Live transfers are enabled. Sending a prepared settlement can move real money to the seller.'
      : 'Live transfers are disabled.', 'settlements-notice'))
    if (settings.canReconcile) container.append(node('p', 'Provider status checks are available for transfers already in progress.'))
    if (notice) {
      const state = node('p', notice, 'settlements-status')
      state.setAttribute('role', 'status')
      container.append(state)
    }

    // A failed send can leave the provider outcome uncertain. Refresh the ledger
    // before showing any available action again, including after a network error.
    async function perform(button, path, options, success, failure, refreshOnFailure = false) {
      if (writing || !isCurrent()) return
      writing = true
      refresh.disabled = true
      button.disabled = true
      error.textContent = ''
      try {
        await request(path, options)
      } catch {
        if (!isCurrent()) return
        if (refreshOnFailure) {
          await reload(failure)
        } else {
          writing = false
          refresh.disabled = false
          button.disabled = false
          error.textContent = failure
        }
        return
      }
      if (isCurrent()) await reload(success)
    }

    if (canSend) {
      const form = node('form', '', 'settlements-form')
      const { wrap: idLabel, input: fulfillment } = labeledInput('Seller fulfillment ID', 'fulfillmentId', 36)
      const { wrap: amountLabel, input: amount } = labeledInput('Reviewed amount (EGP)', 'amount', 20)
      amount.inputMode = 'decimal'
      const { wrap: referenceLabel, input: reference } = labeledInput('Internal COD reconciliation reference', 'collectionReference', 80)
      const prepare = action('Prepare settlement', 'submit')
      form.append(node('h3', 'Review a COD settlement'), node('p', 'Confirm cash was collected and reconciled. Use the reviewed amount for this seller after the ' + settings.holdDays + '-day hold. Preparing creates a reviewable record.'), idLabel, amountLabel, referenceLabel, prepare)
      form.onsubmit = async event => {
        event.preventDefault()
        if (writing || !isCurrent()) return
        const fulfillmentId = fulfillment.value.trim()
        const collectionReference = reference.value.trim()
        const parsed = parseCatalogPrice(amount.value)
        const amountPiasters = parsed.valid && parsed.value !== null ? Math.round(parsed.value * 100) : null
        if (!uuid.test(fulfillmentId) || !collectionProof.test(collectionReference) || !validAmount(amountPiasters)) {
          error.textContent = 'Enter a seller fulfillment ID, a reviewed amount from EGP 1 to EGP 60,000, and a valid internal COD reference.'
          return
        }
        await perform(prepare, endpoint, {
          method: 'POST', body: JSON.stringify({ fulfillmentId, amountPiasters, collectionReference }),
        }, 'Settlement prepared. Review the saved amount and reference before sending.', 'Preparation failed. Check the delivered fulfillment, holding period, amount and collection reference.')
      }
      container.append(form)
    }

    container.append(node('h3', 'Settlement ledger'))
    if (!payouts.length) container.append(node('p', 'No seller settlements have been recorded.'))
    for (const payout of payouts) {
      if (!payout || typeof payout.id !== 'string' || payout.currency !== 'EGP') continue
      const card = node('article', '', 'settlement-card')
      card.append(node('h4', states.get(payout.status) ?? 'Status unavailable'),
        node('p', 'Amount: ' + formatAmount(payout.amountPiasters)))
      for (const [label, value] of [
        ['Seller', payout.sellerId], ['Order', payout.orderId], ['Fulfillment', payout.fulfillmentId],
        ['COD reconciliation reference', payout.collectionReference], ['Provider reference', payout.providerReference],
      ]) {
        if (typeof value === 'string' && value) card.append(node('p', label + ': ' + value))
      }
      if (payout.settlementReviewRequired === true) card.append(node('p', 'A return requires finance review.', 'settlements-notice'))
      const actionPath = endpoint + '/' + encodeURIComponent(payout.id)

      if (canSend && payout.status === 'prepared' && payout.settlementReviewRequired === false &&
          validAmount(payout.amountPiasters) && uuid.test(payout.revision ?? '') && uuid.test(payout.id)) {
        const form = node('form', '', 'settlements-send')
        const label = node('label', '', 'settlements-checkbox')
        const checked = node('input')
        checked.type = 'checkbox'
        checked.required = true
        const send = action('Send live settlement', 'submit')
        send.disabled = true
        checked.onchange = () => { send.disabled = writing || !checked.checked }
        label.append(checked, ' I confirm this real transfer of ' + formatAmount(payout.amountPiasters) + ' to this seller.')
        form.append(label, send)
        form.onsubmit = async event => {
          event.preventDefault()
          if (!checked.checked || writing || !isCurrent()) return
          await perform(send, actionPath + '/send', {
            method: 'POST', body: JSON.stringify({ confirmed: true, amountPiasters: payout.amountPiasters, revision: payout.revision }),
          }, 'Settlement status refreshed. Check the provider outcome in the ledger.', 'The transfer outcome could not be confirmed. Review the refreshed ledger before taking another action.', true)
        }
        card.append(form)
      }
      if (settings.canReconcile && inquiryStates.has(payout.status) && uuid.test(payout.id)) {
        const reconcile = action('Check provider status', 'button')
        reconcile.onclick = () => perform(reconcile, actionPath + '/reconcile', { method: 'POST' },
          'Provider status checked. Review the ledger for the latest outcome.', 'Provider inquiry failed. Refresh or check again when it is available.')
        card.append(reconcile)
      }
      container.append(card)
    }
  } catch {
    if (!isCurrent()) return
    const retry = action('Retry settlements', 'button')
    retry.onclick = () => reload()
    container.replaceChildren(node('h2', 'Seller settlements'), node('p', 'Settlement information is unavailable.', 'settlements-notice'), retry)
  }
}

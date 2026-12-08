import { categories } from '@noor/catalog'
import { presentProviderReadiness } from './provider-presenter.mjs'
import './store-theme.js'
import './admin-portal.css'
import './admin.css'
import './admin-providers.css'
import './admin-sellers.css'
import './admin-test-payouts.css'
import './admin-settlements.css'
import { showAdminTestPayouts } from './admin-test-payouts.js'
import { showAdminSettlements } from './admin-settlements.js'
import { showAdminSellerBosta } from './admin-seller-bosta.js'
import { showAdminSellers } from './admin-sellers.js'
import { platformShipmentPanel, shipmentAllocationPanel } from './admin-shipment-allocation.js'
import { createAccountRequestGuard } from './account-request.mjs'
let token = null, adminView = 'orders'
const navButtons = [...document.querySelectorAll('#navigation [data-page]')]
function selectAdminPage(page) {
  adminView = page
  for (const button of navButtons) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
}
const container = document.querySelector('#orders'), error = document.querySelector('#error')
const viewGuard = createAccountRequestGuard(() => token)
const transitions = { pending: ['confirmed', 'cancelled'], confirmed: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] }
async function request(path, options = {}) { const response = await fetch(path, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }); const body = response.status === 204 ? null : await response.json(); if (!response.ok) throw Error(body?.error || 'Request failed'); return body }
async function load(notice = '') {
  const isCurrent = viewGuard.begin(token)
  error.textContent = ''; container.replaceChildren()
  try {
    const orders = await request('/api/admin/orders')
    if (!isCurrent()) return
    error.textContent = notice
    const title = document.createElement('h2')
    title.textContent = 'Orders'
    container.append(title)
    if (!orders.length) {
      const empty = document.createElement('p')
      empty.className = 'portal-note'
      empty.textContent = 'No orders yet.'
      container.append(empty)
    }
    for (const order of orders) {
      const article = document.createElement('article')
      article.className = 'admin-order portal-card'
      const header = document.createElement('header')
      header.className = 'admin-order-header'
      const heading = document.createElement('h3')
      heading.textContent = 'Order ' + order.id
      const statusBadge = document.createElement('span')
      statusBadge.className = 'portal-status'
      statusBadge.dataset.status = order.status
      statusBadge.textContent = order.status
      header.append(heading, statusBadge)
      const customer = document.createElement('p'); customer.textContent = [order.customer.name, order.customer.email, order.customer.phone, order.customer.address].filter(Boolean).join(' · ')
      const items = document.createElement('p'); items.textContent = order.items.map(i => `${i.name} × ${i.quantity}`).join(', ')
      const total = document.createElement('p'); total.textContent = `${order.currency} ${order.quote ? (order.quote.totalPiasters / 100).toFixed(2) : order.subtotal} · ${order.paymentMethod === 'paymob' ? 'Online payment: ' + order.paymentStatus : 'Cash on delivery'} · ${new Date(order.createdAt).toLocaleString()}`
      total.className = 'admin-order-total'; article.append(header, total, customer, items)
      if (order.returnRequest) article.append(returnPanel(order.returnRequest, isCurrent))
      article.append(shipmentPanel(order, isCurrent))
      const actions = document.createElement('div')
      actions.className = 'portal-actions'
      for (const status of transitions[order.status] || []) {
        const button = document.createElement('button'); button.textContent = `Mark ${status}`
        button.onclick = async () => { button.disabled = true; try { await request(`/api/admin/orders/${encodeURIComponent(order.id)}`, { method: 'PATCH', body: JSON.stringify({ status }) }); if (isCurrent()) await load() } catch (err) { if (isCurrent()) { error.textContent = err.message; button.disabled = false } } }
        actions.append(button)
      }
      if (actions.childElementCount) article.append(actions)
      container.append(article)
    }
  } catch (err) { if (isCurrent()) error.textContent = err.message }
}
function shipmentPanel(order, isCurrent) {
  const disclosure = document.createElement('details')
  const summary = document.createElement('summary'); summary.textContent = 'Fulfillment and shipment'; disclosure.append(summary)
  const body = document.createElement('div'); disclosure.append(body)
  let loading = false, loaded = false
  disclosure.ontoggle = async () => {
    if (!disclosure.open || loaded || loading || !isCurrent()) return
    loading = true; body.textContent = 'Checking fulfillment…'
    try {
      const [result, directory] = await Promise.all([request('/api/admin/orders/' + encodeURIComponent(order.id) + '/seller-fulfillments'), request('/api/admin/sellers').catch(() => ({ sellers: [] }))])
      if (!isCurrent()) return
      if (!Array.isArray(result?.fulfillments)) throw Error('Fulfillment status unavailable.')
      body.replaceChildren(); loaded = true
      if (result.fulfillments.length) {
        const sellers = Array.isArray(directory.sellers) ? directory.sellers : []
        const note = document.createElement('p'); note.textContent = 'Track seller and platform shipments separately. Update the overall order after checking every shipment.'; body.append(note)
        for (const fulfillment of result.fulfillments) {
          const section = document.createElement('section')
          const title = document.createElement('h4'); const seller = sellers.find(entry => entry.id === fulfillment.sellerId); title.textContent = `${seller?.name || 'Seller ' + fulfillment.sellerId} · ${fulfillment.status}`
          const items = document.createElement('p'); items.textContent = (fulfillment.items || []).map(item => `${item.name} × ${item.quantity}`).join(', ')
          const reference = document.createElement('small'); reference.textContent = 'Fulfillment ID: ' + fulfillment.id; section.append(title, reference, items)
          if (fulfillment.carrier || fulfillment.trackingNumber) { const tracking = document.createElement('p'); tracking.textContent = `${fulfillment.carrier || ''} · ${fulfillment.trackingNumber || ''}`; section.append(tracking) }
          body.append(section)
        }
        body.append(shipmentAllocationPanel({ order, sellers, request, isCurrent, platformForms: {
          book: () => bostaForm(order, isCurrent, true),
          reconcile: () => bostaReconcileForm(order, isCurrent),
          manual: () => manualTrackingForm(order, isCurrent),
        } }))
      } else {
        const note = document.createElement('p'); note.textContent = 'No seller fulfillment records. Platform shipment controls apply.'; body.append(note)
        if (order.bostaBooking) { const status = document.createElement('p'); status.textContent = 'Bosta booking: ' + order.bostaBooking.state + (order.bostaBooking.tracking_number ? ' · ' + order.bostaBooking.tracking_number : ''); body.append(status); if (['submitting', 'needs_review'].includes(order.bostaBooking.state)) body.append(bostaReconcileForm(order, isCurrent)) }
        if (order.status === 'confirmed' && order.quote && !order.shipment && !order.bostaBooking) body.append(bostaForm(order, isCurrent))
        if (!['cancelled', 'delivered'].includes(order.status) && !order.bostaBooking) body.append(manualTrackingForm(order, isCurrent))
        else if (order.shipment) { const tracking = document.createElement('p'); tracking.textContent = order.shipment.carrier + ' · ' + order.shipment.trackingNumber; body.append(tracking) }
        if (order.bostaBooking?.state === 'booked') body.append(platformShipmentPanel({ order, request, isCurrent }))
      }
    } catch (err) { if (isCurrent()) { body.textContent = ''; const warning = document.createElement('p'); warning.setAttribute('role', 'alert'); warning.textContent = 'Could not load fulfillment status. Close and reopen to retry.'; body.append(warning) } }
    finally { loading = false }
  }
  return disclosure
}
document.querySelector('#login').addEventListener('submit', async e => { e.preventDefault(); error.textContent = ''; try { const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: document.querySelector('#email').value, password: document.querySelector('#password').value }) }); token = result.token; document.querySelector('#password').value = ''; if (result.user.role !== 'admin') { await request('/api/auth/logout', { method: 'POST' }); token = null; throw Error('Administrator access required.') } e.target.hidden = true; document.querySelector('#navigation').hidden = false; selectAdminPage('orders'); await load() } catch (err) { error.textContent = err.message } })
document.querySelector('#logout').onclick = async () => { adminView = null; viewGuard.invalidate(); container.replaceChildren(); try { await request('/api/auth/logout', { method: 'POST' }) } finally { token = null; container.replaceChildren(); document.querySelector('#login').hidden = false; document.querySelector('#navigation').hidden = true } }
function field(form, label, name, value, type = 'text') { const wrap = document.createElement('label'); wrap.append(label); const input = document.createElement('input'); input.name = name; input.type = type; input.value = value ?? ''; input.required = true; if (type === 'number') { input.min = name === 'price' ? '1' : '0'; input.step = '1' } wrap.append(input); form.append(wrap) }
function descriptionField(form, label, name, value) { const wrap = document.createElement('label'); wrap.append(label); const input = document.createElement('textarea'); input.name = name; input.value = value ?? ''; input.maxLength = 3000; input.rows = 4; wrap.append(input); form.append(wrap) }
function productForm(product = {}, isCurrent = () => true) { const form = document.createElement('form'); form.className = 'admin-product-form'; field(form, 'Name', 'name', product.name); field(form, 'Arabic name (optional)', 'nameAr', product.nameAr); form.elements.nameAr.required = false; form.elements.nameAr.maxLength = 160; field(form, 'Brand', 'brand', product.brand); field(form, 'Arabic brand (optional)', 'brandAr', product.brandAr); form.elements.brandAr.required = false; form.elements.brandAr.maxLength = 100; descriptionField(form, 'Description (optional)', 'description', product.description); descriptionField(form, 'Arabic description (optional)', 'descriptionAr', product.descriptionAr); descriptionField(form, 'Specifications (optional, one per line)', 'specifications', product.specifications); descriptionField(form, 'Arabic specifications (optional, one per line)', 'specificationsAr', product.specificationsAr); field(form, 'Image URL (HTTPS)', 'image', product.image, 'url'); field(form, 'Price (AED, legacy)', 'price', product.price, 'number'); field(form, 'Egypt price (EGP, VAT included)', 'egpPrice', product.egpPrice ?? '', 'number'); field(form, 'Egypt VAT rate (basis points)', 'egyptVatBps', product.egyptVatBps ?? 1400, 'number'); field(form, 'Stock', 'stock', product.stock ?? 0, 'number'); const label = document.createElement('label'); label.append('Category'); const select = document.createElement('select'); select.name = 'category'; for (const c of categories.filter(c => c.id !== 'all')) select.add(new Option(c.label, c.id, false, product.category === c.id)); label.append(select); form.append(label); const activeLabel = document.createElement('label'); activeLabel.append('Visible'); const active = document.createElement('input'); active.type = 'checkbox'; active.name = 'active'; active.checked = product.active ?? true; activeLabel.append(active); form.append(activeLabel); const button = document.createElement('button'); button.textContent = product.id ? 'Save changes' : 'Add product'; form.append(button); form.onsubmit = async e => { e.preventDefault(); button.disabled = true; error.textContent = ''; const data = new FormData(form); try { await request(product.id ? '/api/admin/products/' + encodeURIComponent(product.id) : '/api/admin/products', { method: product.id ? 'PATCH' : 'POST', body: JSON.stringify({ name: data.get('name'), nameAr: data.get('nameAr'), brand: data.get('brand'), brandAr: data.get('brandAr'), description: data.get('description'), descriptionAr: data.get('descriptionAr'), specifications: data.get('specifications'), specificationsAr: data.get('specificationsAr'), image: data.get('image'), category: data.get('category'), price: Number(data.get('price')), egpPrice: Number(data.get('egpPrice')), egyptVatBps: Number(data.get('egyptVatBps')), stock: Number(data.get('stock')), active: active.checked }) }); if (isCurrent()) await showProducts() } catch (err) { if (isCurrent()) { error.textContent = err.message; button.disabled = false } } }; return form }
async function showProducts() {
  const isCurrent = viewGuard.begin(token)
  error.textContent = ''; container.replaceChildren()
  try {
    const products = await request('/api/admin/products')
    if (!isCurrent()) return
    const title = document.createElement('h2'); title.textContent = 'Products'; const add = document.createElement('details'); add.className = 'portal-card admin-product'; const summary = document.createElement('summary'); summary.textContent = 'Add product'; add.append(summary, productForm({}, isCurrent)); container.append(title, add)
    for (const product of products) {
      const details = document.createElement('details')
      details.className = 'portal-card admin-product'
      const summary = document.createElement('summary')
      summary.textContent = product.name
      const reference = document.createElement('small')
      reference.textContent = product.id
      details.append(summary, reference, productForm(product, isCurrent))
      container.append(details)
    }
  } catch (err) { if (isCurrent()) error.textContent = err.message }
}
async function showList(path, title, format) {
  const isCurrent = viewGuard.begin(token)
  error.textContent = ''; container.replaceChildren()
  try {
    const entries = await request(path)
    if (!isCurrent()) return
    const heading = document.createElement('h2'); heading.textContent = title; container.append(heading)
    if (!entries.length) container.append('No entries yet.')
    for (const entry of entries) { const article = document.createElement('article'); article.textContent = format(entry); container.append(article) }
  } catch (err) { if (isCurrent()) error.textContent = err.message }
}
document.querySelector('#navigation').onclick = e => { const page = e.target.dataset.page; if (page) selectAdminPage(page); if (page === 'sellers') { const isCurrent = viewGuard.begin(token); showAdminSellers({ request, container, error, isCurrent }) } if (page === 'test-payouts') { const isCurrent = viewGuard.begin(token); showAdminTestPayouts({ request, container, error, isCurrent }) } if (page === 'settlements') { const isCurrent = viewGuard.begin(token); showAdminSettlements({ request, container, error, isCurrent }) } if (page === 'seller-courier') { const isCurrent = viewGuard.begin(token); showAdminSellerBosta({ request, container, error, isCurrent }) } if (page === 'providers') showProviders(); if (page === 'orders') load(); if (page === 'products') showProducts(); if (page === 'customers') showList('/api/admin/customers', 'Customers', c => `${c.name} · ${c.email} · Joined ${new Date(c.created_at).toLocaleString()}`); if (page === 'audit') showList('/api/admin/audit', 'Recent activity', a => `${a.created_at} · ${a.action} · ${a.target} · ${a.actor_id}`); if (page === 'notifications') showList('/api/admin/notifications', 'Order notifications', n => `${n.created_at} · ${n.recipient} · ${n.status} · ${n.attempts} attempts`) }

function manualTrackingForm(order, isCurrent) {
  const form = document.createElement('form'); field(form, 'Carrier', 'carrier', order.shipment?.carrier); field(form, 'Tracking number', 'trackingNumber', order.shipment?.trackingNumber); field(form, 'Tracking URL (optional HTTPS)', 'trackingUrl', order.shipment?.trackingUrl, 'url'); form.elements.trackingUrl.required = false
  const submit = document.createElement('button'); submit.textContent = 'Save tracking'; form.append(submit)
  form.onsubmit = async event => { event.preventDefault(); if (!isCurrent() || submit.disabled) return; submit.disabled = true; const data = new FormData(form); try { await request('/api/admin/orders/' + encodeURIComponent(order.id) + '/shipment', { method: 'PATCH', body: JSON.stringify(Object.fromEntries(data.entries())) }); if (isCurrent()) await load() } catch (err) { if (isCurrent()) { error.textContent = err.message; submit.disabled = false } } }
  return form
}
function bostaForm(order, isCurrent, platformLegOnly = false) {
  const form = document.createElement('form'); const title = document.createElement('h3'); title.textContent = platformLegOnly ? 'Book Bosta for the platform shipment' : 'Book Bosta delivery'; form.append(title); field(form, 'Bosta city', 'city'); field(form, 'Bosta district ID', 'districtId')
  const checked = document.createElement('input')
  if (platformLegOnly) { const label = document.createElement('label'); checked.type = 'checkbox'; checked.required = true; label.append(checked, ' I confirm this Bosta booking covers the platform shipment only.'); form.append(label) }
  const button = document.createElement('button'); button.textContent = 'Book delivery'; form.append(button)
  form.onsubmit = async event => { event.preventDefault(); if (!isCurrent() || button.disabled || (platformLegOnly && !checked.checked)) return; button.disabled = true; error.textContent = ''; try { await request('/api/admin/orders/' + encodeURIComponent(order.id) + '/bosta', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) }); if (isCurrent()) await load() } catch (err) { if (isCurrent()) await load(err.message) } }
  return form
}
function bostaReconcileForm(order, isCurrent) {
  const form = document.createElement('form'); const title = document.createElement('h3'); title.textContent = 'Reconcile Bosta booking'; form.append(title); const select = document.createElement('select'); select.name = 'outcome'
  for (const [value, label] of [['', 'Choose confirmed outcome'], ['booked', 'Booked — enter tracking number'], ['not_booked', 'No shipment was created']]) { const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option) }
  select.required = true; form.append(select); field(form, 'Tracking number if booked', 'trackingNumber'); form.elements.trackingNumber.required = false; const label = document.createElement('label'); const checked = document.createElement('input'); checked.type = 'checkbox'; checked.required = true; label.append(checked, ' I checked this outcome in Bosta'); form.append(label); const button = document.createElement('button'); button.textContent = 'Save reconciliation'; form.append(button)
  form.onsubmit = async event => { event.preventDefault(); button.disabled = true; try { await request('/api/admin/orders/' + encodeURIComponent(order.id) + '/bosta/reconcile', { method: 'POST', body: JSON.stringify({ outcome: select.value, trackingNumber: form.elements.trackingNumber.value, checkedBosta: checked.checked }) }); if (isCurrent()) await load() } catch (err) { if (isCurrent()) { button.disabled = false; error.textContent = err.message } } }
  return form
}
function returnPanel(ret, isCurrent) {
  const panel = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'Return request: ' + ret.status; const reason = document.createElement('p'); reason.textContent = ret.reason; panel.append(heading, reason)
  if (ret.status === 'requested') {
    const note = document.createElement('p'); note.textContent = 'Approving records the decision only; arrange collection and any refund separately.'; panel.append(note)
    for (const status of ['approved', 'declined']) { const button = document.createElement('button'); button.type = 'button'; button.textContent = status === 'approved' ? 'Approve return' : 'Decline return'; button.onclick = async () => { button.disabled = true; try { await request('/api/admin/returns/' + encodeURIComponent(ret.id), { method: 'PATCH', body: JSON.stringify({ status }) }); if (isCurrent()) await load() } catch (err) { if (isCurrent()) { error.textContent = err.message; button.disabled = false } } }; panel.append(button, ' ') }
  }
  return panel
}
async function showProviders() {
  const isCurrent = viewGuard.begin(token)
  error.textContent = ''
  container.replaceChildren()
  const loading = document.createElement('p')
  loading.setAttribute('role', 'status')
  loading.textContent = 'Loading provider configuration…'
  container.append(loading)
  try {
    const providers = presentProviderReadiness(await request('/api/admin/providers'))
    if (!isCurrent()) return
    container.replaceChildren()
    const header = document.createElement('div'); header.className = 'providers-header'
    const title = document.createElement('h2'); title.textContent = 'Provider configuration'
    const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'providers-refresh'; refresh.textContent = 'Refresh'; refresh.onclick = showProviders
    header.append(title, refresh)
    const note = document.createElement('p'); note.className = 'providers-note'; note.textContent = 'These checks reflect the deployment settings. Live provider connectivity and account approval still need verification. Paymob has separate local simulation, provider test and live modes. Live payments require an explicit production configuration. Amazon SES can be configured through SMTP. Keep provider credentials in the hosting environment.'
    const grid = document.createElement('div'); grid.className = 'providers-grid'
    for (const provider of providers) {
      const card = document.createElement('article'); card.className = 'provider-card'
      const name = document.createElement('h3'); name.textContent = provider.name
      const status = document.createElement('span'); status.className = 'provider-status'; status.textContent = provider.status
      const mode = document.createElement('p'); mode.className = 'provider-mode'; mode.textContent = provider.mode
      const verification = document.createElement('p'); verification.className = 'provider-verification'; verification.textContent = 'Provider verification: not checked'
      const checks = document.createElement('ul'); checks.className = 'provider-checks'
      for (const check of provider.checks) { const row = document.createElement('li'); const label = document.createElement('span'); label.textContent = check.label; const value = document.createElement('b'); value.textContent = check.result; row.append(label, value); checks.append(row) }
      card.append(name, status, mode, verification, checks); grid.append(card)
    }
    container.append(header, note, grid)
    if (!providers.length) { const empty = document.createElement('p'); empty.textContent = 'No provider configuration is available.'; container.append(empty) }
  } catch (err) {
    if (!isCurrent()) return
    container.replaceChildren()
    error.textContent = err.message || 'Provider status is unavailable.'
  }
}

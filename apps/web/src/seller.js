import { categories, arabicCategories, arabicMessages, formatEgyptPrice } from '@noor/catalog'
import { parseSellerDeliveryFee } from './seller-delivery.mjs'
import './store-theme.js'
import './admin-portal.css'
import './seller.css'
import './cairo.css'

const ar = localStorage.getItem('zanqela-language') === 'ar'
const t = (en, arabic) => ar ? arabic : en
const translate = value => ar ? arabicMessages[value] || value : value
document.documentElement.lang = ar ? 'ar' : 'en'
document.documentElement.dir = ar ? 'rtl' : 'ltr'
document.title = t('Seller portal · Zanqela', 'بوابة البائع · زنقيلا')
document.querySelector('#seller-heading').textContent = t('Manage your catalog', 'إدارة منتجاتك')
document.querySelector('#seller-subtitle').textContent = t('Manage your own products, prices and stock.', 'أدر منتجاتك وأسعارك ومخزونك.')
document.querySelector('#store-link').textContent = t('Return to store', 'العودة إلى المتجر')
const app = document.querySelector('#seller-app'), message = document.querySelector('#seller-message')
let token = null, seller = null, generation = 0, viewGeneration = 0
const element = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node }
function showError(value) { message.textContent = translate(value); message.hidden = !value }
async function request(path, options = {}, requestToken = token) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(requestToken ? { Authorization: 'Bearer ' + requestToken } : {}) } })
  let data = null
  if (response.status !== 204) { try { data = await response.json() } catch { throw Error(t('Service response is unavailable.', 'استجابة الخدمة غير متاحة.')) } }
  if (!response.ok) throw Error(data?.error || t('Request failed.', 'تعذر تنفيذ الطلب.'))
  return data
}
function addField(form, labelText, name, value = '', options = {}) {
  const label = element('label', labelText, options.wide ? 'seller-wide' : undefined)
  const input = document.createElement(options.multiline ? 'textarea' : 'input')
  input.name = name
  if (!options.multiline) input.type = options.type || 'text'
  if (options.required) input.required = true
  if (options.maxLength) input.maxLength = options.maxLength
  if (options.min !== undefined) input.min = String(options.min)
  if (options.max !== undefined) input.max = String(options.max)
  if (options.type === 'number') input.step = '1'
  if (options.type === 'url') input.pattern = 'https://.+'
  input.value = value ?? ''
  label.append(input); form.append(label); return input
}
function productForm(product = {}) {
  const form = element('form', undefined, 'seller-form')
  addField(form, t('Product name', 'اسم المنتج'), 'name', product.name, { required: true, maxLength: 160 })
  addField(form, t('Arabic product name', 'اسم المنتج بالعربية'), 'nameAr', product.nameAr, { maxLength: 160 })
  addField(form, t('Brand', 'العلامة التجارية'), 'brand', product.brand, { required: true, maxLength: 100 })
  addField(form, t('Arabic brand', 'العلامة التجارية بالعربية'), 'brandAr', product.brandAr, { maxLength: 100 })
  addField(form, t('Description', 'الوصف'), 'description', product.description, { multiline: true, wide: true, maxLength: 3000 })
  addField(form, t('Arabic description', 'الوصف بالعربية'), 'descriptionAr', product.descriptionAr, { multiline: true, wide: true, maxLength: 3000 })
  addField(form, t('Specifications', 'المواصفات'), 'specifications', product.specifications, { multiline: true, wide: true, maxLength: 3000 })
  addField(form, t('Arabic specifications', 'المواصفات بالعربية'), 'specificationsAr', product.specificationsAr, { multiline: true, wide: true, maxLength: 3000 })
  addField(form, t('Product image URL (HTTPS)', 'رابط صورة المنتج (HTTPS)'), 'image', product.image, { type: 'url', required: true, maxLength: 2048, wide: true })
  addField(form, t('Price in EGP (VAT included)', 'السعر بالجنيه المصري (شامل الضريبة)'), 'egpPrice', product.egpPrice, { type: 'number', required: true, min: 1, max: 1000000 })
  addField(form, t('Stock quantity', 'كمية المخزون'), 'stock', product.stock ?? 0, { type: 'number', required: true, min: 0, max: 1000000 })
  const categoryLabel = element('label', t('Department', 'القسم')); const category = document.createElement('select'); category.name = 'category'
  for (const c of categories.filter(c => c.id !== 'all')) category.add(new Option(ar ? (arabicCategories[c.id] || c.label) : c.label, c.id, false, product.category === c.id))
  categoryLabel.append(category); form.append(categoryLabel)
  const activeLabel = element('label', undefined, 'seller-check'); const active = document.createElement('input'); active.type = 'checkbox'; active.checked = product.active ?? true; activeLabel.append(active, t('Visible in the store', 'ظاهر في المتجر')); form.append(activeLabel)
  const submit = element('button', product.id ? t('Save product', 'حفظ المنتج') : t('Add product', 'إضافة المنتج'), 'seller-button'); submit.type = 'submit'; form.append(submit)
  form.onsubmit = async event => {
    event.preventDefault(); const data = new FormData(form); const submittedToken = token; const submittedGeneration = generation; const submittedView = viewGeneration
    const fields = Object.fromEntries(data.entries()); fields.egpPrice = Number(fields.egpPrice); fields.stock = Number(fields.stock); fields.active = active.checked
    submit.disabled = true; showError('')
    try { await request(product.id ? '/api/seller/products/' + encodeURIComponent(product.id) : '/api/seller/products', { method: product.id ? 'PATCH' : 'POST', body: JSON.stringify(fields) }); if (token === submittedToken && generation === submittedGeneration && submittedView === viewGeneration) await showCatalog(t('Product saved.', 'تم حفظ المنتج.')) }
    catch (err) { if (token === submittedToken && generation === submittedGeneration && submittedView === viewGeneration) { showError(err.message); submit.disabled = false } }
  }
  return form
}
async function signOut() { const previous = token; token = null; seller = null; generation++; sessionStorage.removeItem('noor-session'); showError(''); showLogin(); try { await request('/api/auth/logout', { method: 'POST' }, previous) } catch {} }
function signOutButton() { const button = element('button', t('Sign out', 'تسجيل الخروج'), 'seller-button seller-secondary'); button.type = 'button'; button.onclick = signOut; return button }
async function showCatalog(notice = '') {
  if (seller?.status !== 'active') { app.replaceChildren(element('p', t('This seller account is suspended. Contact the store administrator.', 'حساب البائع هذا موقوف. يرجى التواصل مع مسؤول المتجر.'), 'seller-notice'), signOutButton()); return }
  const submittedToken = token, submittedGeneration = generation, submittedView = ++viewGeneration; showError(''); app.replaceChildren(element('p', t('Loading products…', 'جارٍ تحميل المنتجات…'), 'seller-muted'))
  try {
    const result = await request('/api/seller/products')
    if (submittedToken !== token || submittedGeneration !== generation || submittedView !== viewGeneration) return
    if (!Array.isArray(result?.products)) throw Error(t('Could not load products.', 'تعذر تحميل المنتجات.'))
    app.replaceChildren()
    app.append(sellerNavigation('products')); const heading = element('h2', t('Your products', 'منتجاتك')); app.append(heading)
    const welcome = element('p', `${t('Seller', 'البائع')}: ${seller.name}`, 'seller-muted'); app.append(welcome)
    const fulfillment = element('p', t('Fulfillment records and tracking are managed in Orders. Recording tracking does not book a courier.', 'تُدار سجلات الطلبات والتتبع في قسم الطلبات. تسجيل التتبع لا يحجز شركة توصيل.'), 'seller-notice'); app.append(fulfillment)
    if (notice) { const status = element('p', notice, 'seller-notice'); status.setAttribute('role', 'status'); app.append(status) }
    const add = element('details', undefined, 'seller-card seller-add-product'); const addSummary = element('summary', t('Add a product', 'إضافة منتج')); add.append(addSummary, productForm()); app.append(add)
    if (!result.products.length) app.append(element('p', t('You have not added any products yet.', 'لم تضف أي منتجات بعد.'), 'seller-muted'))
    for (const product of result.products) {
      const details = element('details', undefined, 'seller-card'); const summary = document.createElement('summary'); const name = element('strong', ar && product.nameAr ? product.nameAr : product.name); const meta = element('span', ` · ${product.egpPrice} ${t('EGP', 'ج.م')} · ${t('Stock', 'المخزون')}: ${product.stock}`); summary.append(name, meta); details.append(summary, productForm(product)); app.append(details)
    }
  } catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { app.replaceChildren(); showError(err.message); const retry = element('button', t('Retry', 'إعادة المحاولة'), 'seller-button'); retry.type = 'button'; retry.onclick = () => showCatalog(); app.append(retry, ' ', signOutButton()) } }
}
function showLogin() {
  app.replaceChildren(); const card = element('section', undefined, 'seller-card seller-sign-in'); const title = element('h2', t('Sign in as a seller', 'تسجيل الدخول كبائع')); const intro = element('p', t('Use an account approved by the store administrator.', 'استخدم حساباً وافق عليه مسؤول المتجر.'), 'seller-muted')
  const form = element('form', undefined, 'seller-form'); const email = addField(form, t('Email', 'البريد الإلكتروني'), 'email', '', { type: 'email', required: true, wide: true }); email.autocomplete = 'username'; const password = addField(form, t('Password', 'كلمة المرور'), 'password', '', { type: 'password', required: true, wide: true }); password.autocomplete = 'current-password'
  const submit = element('button', t('Sign in', 'تسجيل الدخول'), 'seller-button'); submit.type = 'submit'; form.append(submit)
  form.onsubmit = async event => { event.preventDefault(); submit.disabled = true; showError(''); try { const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: email.value, password: password.value }) }, null); password.value = ''; const candidate = result.token; const profile = await request('/api/seller/me', {}, candidate); if (!profile?.seller?.id) throw Error(t('Seller account is unavailable.', 'حساب البائع غير متاح.')); token = candidate; seller = profile.seller; generation++; sessionStorage.setItem('noor-session', token); await showCatalog() } catch (err) { password.value = ''; showError(err.message); submit.disabled = false } }
  card.append(title, intro, form); app.append(card)
}
async function restore() {
  const existing = sessionStorage.getItem('noor-session')
  if (existing) { try { const profile = await request('/api/seller/me', {}, existing); if (!profile?.seller?.id) throw Error('Seller account unavailable'); token = existing; seller = profile.seller; generation++; await showCatalog(); return } catch {} }
  showLogin()
}
restore()

function sellerNavigation(active) {
  const toolbar = element('div', undefined, 'seller-toolbar portal-nav')
  const nav = element('nav', undefined, 'seller-tabs'); nav.setAttribute('aria-label', t('Seller navigation', 'تنقل البائع'))
  for (const [id, label, action] of [['products', t('Products', 'المنتجات'), showCatalog], ['orders', t('Orders', 'الطلبات'), showFulfillments], ['delivery', t('Delivery', 'التوصيل'), showDelivery], ['payouts', t('Test payouts', 'الدفعات التجريبية'), showPayouts]]) {
    const button = element('button', label, 'seller-button seller-secondary'); button.type = 'button'; if (active === id) button.setAttribute('aria-current', 'page'); button.onclick = () => action(); nav.append(button)
  }
  toolbar.append(nav, signOutButton()); return toolbar
}
async function showDelivery(notice = '') {
  if (seller?.status !== 'active') { await showCatalog(); return }
  const submittedToken = token, submittedGeneration = generation, submittedView = ++viewGeneration
  showError(''); app.replaceChildren(element('p', t('Loading delivery settings…', 'جارٍ تحميل إعدادات التوصيل…'), 'seller-muted'))
  try {
    const rate = await request('/api/seller/delivery-rates')
    if (submittedToken !== token || submittedGeneration !== generation || submittedView !== viewGeneration) return
    app.replaceChildren(sellerNavigation('delivery'), element('h2', t('Delivery fee', 'رسوم التوصيل')))
    const card = element('section', undefined, 'seller-card')
    card.append(element('p', t('This VAT-inclusive fee is charged once for your products in an order. It does not book a courier.', 'تُحتسب هذه الرسوم الشاملة للضريبة مرة واحدة لمنتجاتك في الطلب. لا يؤدي ذلك إلى حجز شركة توصيل.'), 'seller-muted'))
    card.append(element('p', `${t('Platform default', 'الرسوم الافتراضية للمنصة')}: ${formatEgyptPrice(rate.defaultFeeEgp, ar ? 'ar' : 'en')}`, 'seller-notice'))
    if (notice) { const status = element('p', notice, 'seller-notice'); status.setAttribute('role','status'); card.append(status) }
    const form = element('form', undefined, 'seller-form')
    const input = addField(form, t('Custom fee in whole EGP', 'رسوم مخصصة بالجنيه المصري دون كسور'), 'fee', rate.feeEgp ?? '', {wide:true,maxLength:20})
    input.inputMode = 'numeric'; input.placeholder = t('Enter a fee, including zero for free delivery', 'أدخل الرسوم، أو صفر للتوصيل المجاني')
    const save = element('button', t('Save custom fee', 'حفظ الرسوم المخصصة'), 'seller-button'); save.type = 'submit'
    const reset = element('button', t('Use platform default', 'استخدام الرسوم الافتراضية'), 'seller-button seller-secondary'); reset.type = 'button'
    const persist = async (value, button) => { button.disabled = true; showError(''); try { await request('/api/seller/delivery-rates', {method:'PATCH',body:JSON.stringify({feeEgp:value})}, submittedToken); if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) await showDelivery(t('Delivery fee saved.', 'تم حفظ رسوم التوصيل.')) } catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { showError(err.message); button.disabled = false } } }
    form.onsubmit = event => { event.preventDefault(); const parsed = parseSellerDeliveryFee(input.value); if (!parsed.valid) { showError(t('Enter a whole EGP amount between 0 and 1,000,000.', 'أدخل مبلغاً صحيحاً بالجنيه المصري من ٠ إلى ١٬٠٠٠٬٠٠٠.')); return }; persist(parsed.value, save) }
    reset.onclick = () => persist(null, reset); form.append(save,reset); card.append(form); app.append(card)
  } catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { app.replaceChildren(sellerNavigation('delivery')); showError(err.message); const retry = element('button', t('Retry', 'إعادة المحاولة'), 'seller-button'); retry.type='button'; retry.onclick=() => showDelivery(); app.append(retry) } }
}
async function showPayouts() {
  if (seller?.status !== 'active') { await showCatalog(); return }
  const submittedToken=token, submittedGeneration=generation, submittedView=++viewGeneration
  showError(''); app.replaceChildren(element('p', t('Loading payouts…', 'جارٍ تحميل الدفعات…'), 'seller-muted'))
  try {
    const [services,liveResult]=await Promise.all([request('/api/seller/test-services',{},submittedToken), request('/api/seller/settlements',{},submittedToken).catch(() => null)])
    if (submittedToken !== token || submittedGeneration !== generation || submittedView !== viewGeneration) return
    app.replaceChildren(sellerNavigation('payouts'), element('h2', t('Payouts', 'الدفعات')))
    const live=element('section',undefined,'seller-card'); live.append(element('h3',t('Live settlement records','سجلات التسوية الفعلية')))
    if (!liveResult || !Array.isArray(liveResult.payouts)) live.append(element('p',t('Live settlement records could not be loaded.','تعذر تحميل سجلات التسوية الفعلية.'),'seller-muted'))
    else {
      live.append(element('p',liveResult.mode === 'live' ? t('Only a verified successful status confirms a transfer.','حالة النجاح المؤكدة فقط تثبت إجراء التحويل.') : t('New live settlements are disabled; existing records remain visible.','التسويات الفعلية الجديدة غير مفعلة؛ تظل السجلات السابقة ظاهرة.'),'seller-muted'))
      const labels={prepared:t('Prepared','مُعدة'),submitting:t('Submitting','جارٍ الإرسال'),pending:t('Pending confirmation','بانتظار التأكيد'),review:t('Under review','قيد المراجعة'),succeeded:t('Verified successful','نجح التحويل المؤكد'),failed:t('Failed','فشل'),held:t('Held','معلّقة')}
      if (!liveResult.payouts.length) live.append(element('p',t('No live settlement records.','لا توجد سجلات تسوية فعلية.'),'seller-muted'))
      for (const payout of liveResult.payouts) { const entry=element('div',undefined,'seller-settlement'); entry.append(element('strong',`${t('Order','الطلب')} ${payout.orderId}`), element('p',Number.isSafeInteger(payout.amountPiasters) ? formatEgyptPrice(payout.amountPiasters/100,ar?'ar':'en') : t('Amount unavailable','المبلغ غير متاح'),'seller-amount'),element('p',labels[payout.status] || t('Status unavailable','الحالة غير متاحة'),'seller-muted')); if (payout.settlementReviewRequired) entry.append(element('p',t('A return requires finance review.','يتطلب الإرجاع مراجعة مالية.'),'seller-notice')); live.append(entry) }
    }
    app.append(live, element('h3', t('Test payout ledger', 'سجل الدفعات التجريبية')))
    app.append(element('p', t('Simulation only: no money is transferred. Amounts are gross item prices, excluding delivery and fees. A return places the entry on hold.', 'محاكاة فقط: لا يتم تحويل أي أموال. المبالغ هي إجمالي أسعار المنتجات دون التوصيل أو الرسوم. يؤدي طلب الإرجاع إلى تعليق السجل.'), 'seller-notice'))
    if (!services.payoutsEnabled) { app.append(element('p', t('Test payouts are not enabled in this environment.', 'الدفعات التجريبية غير مفعلة في هذه البيئة.'), 'seller-muted')); return }
    const result=await request('/api/seller/test-payouts',{},submittedToken)
    if (submittedToken !== token || submittedGeneration !== generation || submittedView !== viewGeneration) return
    if (!Array.isArray(result?.payouts)) throw Error(t('Could not load test payouts.', 'تعذر تحميل الدفعات التجريبية.'))
    if (!result.payouts.length) app.append(element('p', t('No simulated payouts yet. The store administrator records eligible test entries.', 'لا توجد دفعات محاكاة بعد. يسجل مسؤول المتجر السجلات التجريبية المؤهلة.'), 'seller-muted'))
    for (const payout of result.payouts) { const card=element('article',undefined,'seller-card'); card.append(element('h3',`${t('Order', 'الطلب')} ${payout.orderId}`), element('p',formatEgyptPrice(payout.amountPiasters/100,ar?'ar':'en'),'seller-amount'), element('p',payout.status === 'held' ? t('Held after a return request', 'معلّقة بعد طلب إرجاع') : t('Simulated entry — no transfer', 'سجل محاكاة — لا يوجد تحويل'), 'seller-muted')); app.append(card) }
  } catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { app.replaceChildren(sellerNavigation('payouts')); showError(err.message); const retry=element('button',t('Retry','إعادة المحاولة'),'seller-button'); retry.type='button'; retry.onclick=showPayouts; app.append(retry) } }
}
async function saveFulfillment(id, payload, button) {
  const submittedToken = token, submittedGeneration = generation, submittedView = viewGeneration; button.disabled = true; showError('')
  try { await request('/api/seller/fulfillments/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(payload) }); if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) await showFulfillments(t('Tracking status updated.', 'تم تحديث حالة التتبع.')) }
  catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { showError(err.message); button.disabled = false } }
}
async function showFulfillments(notice = '') {
  if (seller?.status !== 'active') { await showCatalog(); return }
  const submittedToken = token, submittedGeneration = generation, submittedView = ++viewGeneration; showError(''); app.replaceChildren(element('p', t('Loading orders…', 'جارٍ تحميل الطلبات…'), 'seller-muted'))
  try {
    const [result, services, courier, liveResponse] = await Promise.all([request('/api/seller/fulfillments',{},submittedToken), request('/api/seller/test-services',{},submittedToken).catch(() => null), request('/api/seller/courier-capabilities',{},submittedToken).catch(() => null), request('/api/seller/bosta-bookings',{},submittedToken).catch(() => null)])
    const bookingResponse = services?.courierEnabled ? await request('/api/seller/test-bookings',{},submittedToken) : {bookings:[]}
    if (submittedToken !== token || submittedGeneration !== generation || submittedView !== viewGeneration) return
    if (!Array.isArray(result?.fulfillments)) throw Error(t('Could not load orders.', 'تعذر تحميل الطلبات.'))
    app.replaceChildren(); app.append(sellerNavigation('orders'), element('h2', t('Your order items', 'منتجاتك في الطلبات')))
    app.append(element('p', t('Only your items are shown. Recording tracking does not book a courier; recipient details are not shown here. Coordinate delivery separately with the store.', 'تظهر منتجاتك فقط. تسجيل التتبع لا يحجز شركة توصيل ولا يعرض بيانات المستلم. نسّق التوصيل مع المتجر بشكل منفصل.'), 'seller-notice'))
    if (notice) { const status = element('p', notice, 'seller-notice'); status.setAttribute('role', 'status'); app.append(status) }
    if (!result.fulfillments.length) app.append(element('p', t('No seller orders yet.', 'لا توجد طلبات للبائع بعد.'), 'seller-muted'))
    for (const order of result.fulfillments) {
      const booking = Array.isArray(bookingResponse?.bookings) ? bookingResponse.bookings.find(item => item.fulfillmentId === order.id) : null
      const liveBooking = Array.isArray(liveResponse?.bookings) ? liveResponse.bookings.find(item => item.fulfillmentId === order.id) : null
      const liveLocked = liveBooking && ['submitting','booked','needs_review'].includes(liveBooking.state)
      const card = element('article', undefined, 'seller-card'); card.append(element('h3', `${t('Order', 'الطلب')} ${order.orderId}`))
      const labels = { pending: t('Pending', 'قيد الانتظار'), shipped: t('Shipped', 'تم الشحن'), delivered: t('Delivered', 'تم التوصيل') }
      card.append(element('p', `${t('Status', 'الحالة')}: ${labels[order.status] || t('Unknown', 'غير معروف')}`, 'seller-muted'))
      if (order.allocation) card.append(element('p', `${t('Your shipment share', 'حصة شحنتك')}: ${formatEgyptPrice(order.allocation.totalPiasters/100, ar?'ar':'en')} · ${order.allocation.reviewed ? t('Reviewed by the store', 'راجعها المتجر') : t('Awaiting store review', 'بانتظار مراجعة المتجر')}`, 'seller-notice'))
      const list = element('ul'); for (const item of Array.isArray(order.items) ? order.items : []) list.append(element('li', `${ar && item.nameAr ? item.nameAr : item.name} × ${item.quantity}`)); card.append(list)
      if (order.carrier || order.trackingNumber) card.append(element('p', `${t('Tracking', 'التتبع')}: ${order.carrier || ''} · ${order.trackingNumber || ''}`, 'seller-muted'))
      if (liveBooking) {
        const states = {submitting:t('Booking is being submitted','جارٍ إرسال الحجز'),booked:t('Bosta booking recorded','تم تسجيل حجز بوسطة'),needs_review:t('Booking requires store review','يتطلب الحجز مراجعة المتجر'),not_booked:t('Store confirmed no booking','أكد المتجر عدم وجود حجز')}
        card.append(element('p',`${t('Live Bosta', 'بوسطة الفعلية')}: ${states[liveBooking.state] || t('Status unavailable','الحالة غير متاحة')}${liveBooking.trackingNumber ? ' · ' + liveBooking.trackingNumber : ''}`,'seller-notice'))
        if (liveLocked) card.append(element('p',t('A booking is not proof of pickup or delivery. The store must verify the live courier status.', 'الحجز ليس دليلاً على الاستلام أو التوصيل. يجب أن يتحقق المتجر من حالة شركة التوصيل.'),'seller-muted'))
      }
      if (order.status === 'pending' && ['confirmed', 'shipped'].includes(order.orderStatus)) {
        if (courier?.liveEnabled && !courier.locationConfigured && !liveLocked) card.append(element('p',t('The store must verify your Bosta pickup location before live booking.', 'يجب أن يتحقق المتجر من موقع استلام بوسطة الخاص بك قبل الحجز الفعلي.'),'seller-notice'))
        if (courier?.liveEnabled && courier.locationConfigured && !liveLocked && !booking && !order.allocation?.reviewed) card.append(element('p',t('The store must review this order’s shipment allocation before live booking.','يجب أن يراجع المتجر توزيع مبلغ شحنات هذا الطلب قبل الحجز الفعلي.'),'seller-notice'))
        if (courier?.liveEnabled && courier.locationConfigured && !liveLocked && !booking && order.allocation?.reviewed) {
          const liveForm=element('form',undefined,'seller-form')
          liveForm.append(element('p',t('The reviewed share determines collection for this shipment. Verified prepaid orders collect zero. The store supplies delivery details to Bosta; only eligible production orders can be booked.', 'تحدد حصة الشحنة التي راجعها المتجر مبلغ التحصيل. لا يُحصّل مبلغ للطلبات المدفوعة المؤكدة. يرسل المتجر بيانات التوصيل إلى بوسطة، ويتاح الحجز للطلبات الإنتاجية المؤهلة فقط.'),'seller-notice seller-wide'))
          addField(liveForm,t('City','المدينة'),'city','',{required:true,maxLength:100})
          addField(liveForm,t('Bosta district ID','معرّف منطقة بوسطة'),'districtId','',{required:true,maxLength:100})
          const submit=element('button',t('Request live Bosta booking','طلب حجز بوسطة الفعلي'),'seller-button'); submit.type='submit'; liveForm.append(submit)
          liveForm.onsubmit=async event => { event.preventDefault(); submit.disabled=true; showError(''); try { await request('/api/seller/fulfillments/' + encodeURIComponent(order.id) + '/bosta-booking',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(liveForm).entries()))},submittedToken); if (submittedToken===token && submittedGeneration===generation && submittedView===viewGeneration) await showFulfillments(t('Bosta booking recorded. Pickup is not yet confirmed.', 'تم تسجيل حجز بوسطة. لم يتم تأكيد الاستلام بعد.')) } catch(err) { if (submittedToken===token && submittedGeneration===generation && submittedView===viewGeneration) { await showFulfillments(); if (submittedToken===token && submittedGeneration===generation) showError(err.message) } } }
          card.append(liveForm)
        }
        if (services?.courierEnabled && !liveLocked) {
          card.append(element('p', t('Test courier simulation only. No real pickup or shipment is booked.', 'محاكاة لشركة توصيل تجريبية فقط. لا يتم حجز استلام أو شحن فعلي.'), 'seller-notice'))
          if (!booking) { const book=element('button',t('Create test booking','إنشاء حجز تجريبي'),'seller-button seller-secondary'); book.type='button'; book.onclick=async () => { book.disabled=true; showError(''); try { await request('/api/seller/fulfillments/' + encodeURIComponent(order.id) + '/test-booking',{method:'POST',body:'{}'},submittedToken); if (submittedToken===token && submittedGeneration===generation && submittedView===viewGeneration) await showFulfillments(t('Test booking created; no courier was contacted.', 'تم إنشاء حجز تجريبي دون التواصل مع شركة توصيل.')) } catch (err) { if (submittedToken===token && submittedGeneration===generation && submittedView===viewGeneration) { showError(err.message); book.disabled=false } } }; card.append(book) }
          else card.append(element('p',`${t('Test tracking', 'تتبع تجريبي')}: ${booking.trackingNumber}`,'seller-muted'))
        }
        if (!liveLocked) { const form = element('form', undefined, 'seller-form'); addField(form, t('Carrier', 'شركة التوصيل'), 'carrier', booking?.carrier || '', { required: true, maxLength: 100 }); addField(form, t('Tracking number', 'رقم التتبع'), 'trackingNumber', booking?.trackingNumber || '', { required: true, maxLength: 120 }); addField(form, t('Tracking URL (optional HTTPS)', 'رابط التتبع (HTTPS اختياري)'), 'trackingUrl', '', { type: 'url', maxLength: 2048, wide: true }); const button = element('button', t('Save tracking and mark shipped', 'حفظ التتبع وتأكيد الشحن'), 'seller-button'); button.type = 'submit'; form.append(button)
          form.onsubmit = event => { event.preventDefault(); const data = Object.fromEntries(new FormData(form).entries()); saveFulfillment(order.id, { status: 'shipped', ...data }, button) }; card.append(form) }
      } else if (order.status === 'pending') card.append(element('p', t('Waiting for store confirmation.', 'في انتظار تأكيد المتجر.'), 'seller-muted'))
      else if (order.status === 'shipped') { const button = element('button', t('Mark delivered', 'تأكيد التوصيل'), 'seller-button'); button.type = 'button'; button.onclick = () => saveFulfillment(order.id, { status: 'delivered' }, button); card.append(button) }
      app.append(card)
    }
  } catch (err) { if (submittedToken === token && submittedGeneration === generation && submittedView === viewGeneration) { app.replaceChildren(sellerNavigation('orders')); showError(err.message); const retry = element('button', t('Retry', 'إعادة المحاولة'), 'seller-button'); retry.type = 'button'; retry.onclick = () => showFulfillments(); app.append(retry) } }
}

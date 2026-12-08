// Only open the Paymob hosted checkout returned by our own API.
export function checkoutDestination(value, paymentMode) {
  if (paymentMode === 'simulation') {
    if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:(?:5189|5199)\/api\/demo\/paymob-checkout\/[a-f0-9]{64}$/.test(value)) throw Error('Invalid payment destination.')
    return value
  }
  // React Native's URL implementation differs between engines; validate the
  // literal host and path before handing the string to the operating system.
  if (typeof value !== 'string' || value.length > 8192 || !/^https:\/\/eg\.checkout\.paymob\.com\/\?[A-Za-z0-9_.~%=&+-]+$/.test(value)) throw Error('Invalid payment destination.')
  let url
  try { url = new URL(value) } catch { throw Error('Invalid payment destination.') }
  if (url.protocol !== 'https:' || url.hostname !== 'eg.checkout.paymob.com' || url.port || url.username || url.password || url.pathname !== '/' || url.hash) throw Error('Invalid payment destination.')
  return url.href
}

// Injection keeps the operating-system handoff testable without opening a real payment page.
export async function openPaymobCheckout(orderId, request, openUrl, paymentMode) {
  const result = await request('/api/my/orders/' + encodeURIComponent(orderId) + '/paymob', { method: 'POST' })
  const resolvedMode = result.paymentMode ?? paymentMode
  if (result.paymentMode && paymentMode && result.paymentMode !== paymentMode) throw Error('Invalid payment destination.')
  const destination = checkoutDestination(result.checkoutUrl, resolvedMode)
  try { await openUrl(destination) } catch { throw Error('Unable to open online payment. Try again from your orders.') }
}

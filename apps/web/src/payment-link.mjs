const FAILURE = 'Unable to open online payment. Try again from your orders.'

// Match the hosted-checkout destination used by the mobile app. Never display
// a provider URL or client secret if the browser handoff fails.
export function checkoutDestination(value, mode, currentOrigin = globalThis.location?.origin) {
  if (mode === 'simulation') {
    if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:(5189|5199)\/api\/demo\/paymob-checkout\/[a-f0-9]{64}$/.test(value) ||
        new URL(value).origin !== currentOrigin) throw Error('Invalid payment destination.')
    return value
  }
  if (typeof value !== 'string' || value.length > 8192 || !/^https:\/\/eg\.checkout\.paymob\.com\/\?[A-Za-z0-9_.~%=&+-]+$/.test(value)) throw Error('Invalid payment destination.')
  let url
  try { url = new URL(value) } catch { throw Error('Invalid payment destination.') }
  if (url.protocol !== 'https:' || url.hostname !== 'eg.checkout.paymob.com' || url.port || url.username || url.password || url.pathname !== '/' || url.hash) throw Error('Invalid payment destination.')
  return url.href
}

export async function openPaymobCheckout(orderId, request, navigate, isCurrent = () => true) {
  try {
    const result = await request('/api/my/orders/' + encodeURIComponent(orderId) + '/paymob', { method: 'POST' })
    const destination = checkoutDestination(result.checkoutUrl, result.paymentMode)
    if (isCurrent()) await navigate(destination)
  } catch { throw Error(FAILURE) }
}

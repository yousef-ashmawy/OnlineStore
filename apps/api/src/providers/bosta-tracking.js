// Business view delivery, rather than the unauthenticated public tracking page.
// https://docs.bosta.co/api/ and its OpenAPI document at /api/api.yaml
const endpoint = 'https://app.bosta.co/api/v2/deliveries/business/'
const limit = 256 * 1024
const validTracking = /^[\w-]{1,120}$/

export class BostaTrackingError extends Error {
  constructor(outcome, retryAfterMs = 0) {
    super('Bosta shipment lookup could not be verified.')
    this.outcome = outcome
    this.retryAfterMs = retryAfterMs
  }
}

async function boundedJson(response) {
  const reader = response.body?.getReader()
  if (!reader) throw new BostaTrackingError('unverified')
  const chunks = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > limit) {
        await reader.cancel().catch(() => {})
        throw new BostaTrackingError('unverified')
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally { reader.releaseLock() }
}

function retryDelay(value, now) {
  const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  return Number.isFinite(delay) ? Math.min(Math.max(0, delay), 86400000) : 0
}

export async function readBostaDelivery({ apiKey, trackingNumber, businessReference, fetchImpl = fetch, now = Date.now() }) {
  if (!apiKey || typeof trackingNumber !== 'string' || !validTracking.test(trackingNumber)) throw new BostaTrackingError('unverified')
  let response
  try {
    response = await fetchImpl(endpoint + encodeURIComponent(trackingNumber), {
      headers: { Authorization: apiKey, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
  } catch { throw new BostaTrackingError('unavailable') }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) throw new BostaTrackingError('unauthorized')
    if (response.status === 429) throw new BostaTrackingError('rate_limited', retryDelay(response.headers.get('retry-after'), now))
    throw new BostaTrackingError('unavailable')
  }
  let result
  try { result = await boundedJson(response) } catch { throw new BostaTrackingError('unverified') }
  const delivery = result?.data
  const updatedAt = typeof delivery?.updatedAt === 'string' ? Date.parse(delivery.updatedAt) : NaN
  const code = delivery?.state?.code
  // Match this business's domestic SEND booking before trusting its state.
  if (result?.success !== true || delivery?.trackingNumber !== trackingNumber ||
      delivery.businessReference !== businessReference || delivery.type?.code !== 10 ||
      !Number.isSafeInteger(code) || code < 0 || code > 2147483647 ||
      !Number.isFinite(updatedAt) || updatedAt > now + 300000) {
    throw new BostaTrackingError('unverified')
  }
  return { code, updatedAt }
}

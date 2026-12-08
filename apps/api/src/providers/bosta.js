const endpoints = { production: 'https://app.bosta.co/api/v2/deliveries?apiVersion=1' }

// This function is intentionally not exposed as an API route until shipment
// persistence and reconciliation are wired up. A timeout is ambiguous: callers
// must reconcile with Bosta before retrying, to avoid duplicate bookings.
export async function createBostaDelivery({ apiKey, environment, payload, fetchImpl = fetch }) {
  if (!apiKey || !endpoints[environment]) throw new Error('Bosta is not configured')
  if (!payload || payload.type !== 10 || !payload.dropOffAddress || !payload.receiver) throw new Error('A deliver order, recipient and drop-off address are required')
  const response = await fetchImpl(endpoints[environment], { method: 'POST', headers: { Authorization: apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`Bosta rejected the request (${response.status})`)
  const result = await response.json()
  // Bosta can report an application-level failure in a successful HTTP response.
  // Do not treat an incomplete response as a booked shipment.
  if (result?.success !== true || !result.data || typeof result.data !== 'object') throw new Error('Bosta did not confirm the delivery; reconcile before retrying')
  return result
}

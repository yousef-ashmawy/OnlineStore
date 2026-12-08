// Shipment links may come from imported orders, so validate them on each client.
export function safeTrackingUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\/[^\s\\/@]+(?:[/?#]|$)/i.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.href : null
  } catch { return null }
}

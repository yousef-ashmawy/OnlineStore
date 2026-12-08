// The seller's purchased quantities and prices must agree with the stored order.
// Both simulations and real payout review use this ceiling, excluding delivery.
export function sellerItemValuePiasters(row) {
  try {
    const snapshot = JSON.parse(row.fulfillment_items)
    const orderItems = JSON.parse(row.order_items)
    const quote = JSON.parse(row.egypt_quote)
    if (!Array.isArray(snapshot) || !snapshot.length || !Array.isArray(orderItems) || quote.currency !== 'EGP' || !Number.isSafeInteger(quote.totalPiasters)) return null
    let total = 0
    const seen = new Set()
    for (const item of snapshot) {
      if (!item || typeof item.productId !== 'string' || seen.has(item.productId) || !Number.isSafeInteger(item.quantity) || item.quantity < 1) return null
      seen.add(item.productId)
      const matches = orderItems.filter(line => line.productId === item.productId)
      if (matches.length !== 1 || matches[0].quantity !== item.quantity || !Number.isSafeInteger(matches[0].unitPrice) || matches[0].unitPrice < 1) return null
      const part = matches[0].unitPrice * item.quantity * 100
      if (!Number.isSafeInteger(part) || !Number.isSafeInteger(total + part)) return null
      total += part
    }
    return total > 0 && total <= quote.totalPiasters ? total : null
  } catch {
    return null
  }
}

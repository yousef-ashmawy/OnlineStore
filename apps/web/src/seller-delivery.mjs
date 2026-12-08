import { parseCatalogPrice } from '@noor/catalog'

// A custom delivery fee is a whole EGP amount. Empty input must not become free delivery.
export function parseSellerDeliveryFee(input) {
  const parsed = parseCatalogPrice(input)
  if (!parsed.valid || parsed.value === null || !Number.isSafeInteger(parsed.value) || parsed.value < 0 || parsed.value > 1000000) return { valid: false, value: null }
  return { valid: true, value: parsed.value }
}

import { catalogPriceRange, matchesStoreFilters } from '@noor/catalog'

export { parseCatalogPrice as parsePriceInput } from '@noor/catalog'

export function priceRange(minimum, maximum) {
  const { min, max, error } = catalogPriceRange(minimum, maximum)
  return error ? { valid: false, reason: error } : { valid: true, min, max }
}

export function matchesCatalogFilters(product, brand, range) {
  return range.valid && matchesStoreFilters(product, brand, range)
}

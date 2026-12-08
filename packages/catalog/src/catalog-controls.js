// Empty bounds leave that side of the price range open. Accept localized
// digits and grouping only when the groups describe an unambiguous EGP value.
export function parseCatalogPrice(input) {
  const text = String(input).trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, '.').replace(/٬/g, ',')
  if (!text) return { valid: true, value: null }
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/.test(text)) return { valid: false, value: null }

  const value = Number(text.replaceAll(',', ''))
  return value <= 100000000 ? { valid: true, value } : { valid: false, value: null }
}

export function catalogPriceRange(minimum, maximum) {
  const min = parseCatalogPrice(minimum)
  const max = parseCatalogPrice(maximum)
  if (!min.valid || !max.valid) return { min: null, max: null, error: 'invalid' }
  if (min.value !== null && max.value !== null && min.value > max.value) return { min: null, max: null, error: 'range' }
  return { min: min.value, max: max.value, error: null }
}

export function matchesStoreFilters(product, brand, range) {
  if (range.error || (brand && product.brand !== brand)) return false
  const price = product.price
  return Number.isFinite(price) && (range.min === null || price >= range.min) && (range.max === null || price <= range.max)
}

function rankedProducts(products, value, ascending) {
  return products.map(product => ({ product, score: value(product) }))
    .sort((a, b) => {
      if (!Number.isFinite(a.score)) return Number.isFinite(b.score) ? 1 : 0
      if (!Number.isFinite(b.score)) return -1
      return ascending ? a.score - b.score : b.score - a.score
    })
    .map(entry => entry.product)
}

export function sortCatalogProducts(products, sort, searchRank) {
  if (sort === 'price-low' || sort === 'price-high') return rankedProducts(products, product => product.price, sort === 'price-low')
  if (sort === 'rating') return rankedProducts(products, product => product.rating, false)
  if (searchRank) return rankedProducts(products, searchRank, false)
  return products
}

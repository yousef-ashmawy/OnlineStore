import { demoProductDetails } from './demo-product-details.js'
import { arabicDemoNames } from './arabic.js'

export const MAX_COMPARE_PRODUCTS = 4

// Comparison selection follows the current catalog: stale or inactive products
// are removed, duplicates are ignored, and the user's original order remains.
export function reconcileCompareIds(ids, products) {
  if (!Array.isArray(ids) || !Array.isArray(products)) return []
  const activeIds = new Set(products.filter(product => product && typeof product.id === 'string' && product.id.trim() && product.active !== false).map(product => product.id))
  const result = []
  for (const id of ids) {
    if (typeof id === 'string' && activeIds.has(id) && !result.includes(id)) result.push(id)
    if (result.length === MAX_COMPARE_PRODUCTS) break
  }
  return result
}

export function toggleCompareProduct(ids, productId, products) {
  const productIds = reconcileCompareIds(ids, products)
  if (productIds.includes(productId)) return { productIds: productIds.filter(id => id !== productId), status: 'removed' }
  if (!Array.isArray(products) || typeof productId !== 'string' || !productId.trim() || !products.some(product => product && product.id === productId && product.active !== false)) {
    return { productIds, status: 'unavailable' }
  }
  if (productIds.length >= MAX_COMPARE_PRODUCTS) return { productIds, status: 'limit' }
  return { productIds: [...productIds, productId], status: 'added' }
}

function localizedText(product, field, language) {
  const requested = language === 'ar' ? `${field}Ar` : field
  const value = typeof product[requested] === 'string' ? product[requested].trim() : ''
  if (value) return value
  // Never substitute demo text for merchant-supplied text in another language.
  if (product[field]?.trim?.() || product[`${field}Ar`]?.trim?.()) return null
  const demo = product.demo === true ? demoProductDetails[product.name] : undefined
  return demo?.[requested]?.trim() || null
}

// Only return data actually present in the catalog or the marked demo dataset.
// Missing values remain null so clients can show an honest empty-state label.
export function comparisonProducts(ids, products, language = 'en') {
  const selected = reconcileCompareIds(ids, products)
  const byId = new Map()
  for (const product of Array.isArray(products) ? products : []) {
    if (product && product.active !== false && !byId.has(product.id)) byId.set(product.id, product)
  }
  return selected.map(id => {
    const product = byId.get(id)
    return {
      id,
      name: language === 'ar' ? (typeof product.nameAr === 'string' && product.nameAr.trim() ? product.nameAr.trim() : (product.demo === true && arabicDemoNames[product.id]) || product.name || null) : product.name ?? null,
      image: product.image ?? null,
      price: Number.isFinite(product.price) && product.price >= 0 ? product.price : null,
      currency: product.currency ?? null,
      category: product.category ?? null,
      brand: language === 'ar' && typeof product.brandAr === 'string' && product.brandAr.trim() ? product.brandAr.trim() : product.brand || null,
      inStock: Number.isFinite(product.stock) && product.stock >= 0 ? product.stock > 0 : null,
      description: localizedText(product, 'description', language),
      specifications: localizedText(product, 'specifications', language),
    }
  })
}

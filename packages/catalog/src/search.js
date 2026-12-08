import { arabicCategories } from './arabic.js'

export function normalizeSearch(value) {
  return String(value ?? '').toLocaleLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim()
}

// A single insertion, deletion, replacement or adjacent swap; applied only to
// longer words so a short, incomplete query does not produce noisy matches.
function oneEditApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0, j = 0, edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++edits > 1) return false
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2 }
    else if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else { i++; j++ }
  }
  return edits + Number(i < a.length || j < b.length) <= 1
}

export function productSearchScore(product, query, categoryLabel = '') {
  const terms = normalizeSearch(query).split(' ').filter(Boolean)
  if (!terms.length) return 0
  const fields = [
    [product.name, 10], [product.nameAr, 10], [product.brand, 7], [product.brandAr, 7],
    [product.category, 5], [categoryLabel, 5], [arabicCategories[product.category], 5],
    [product.description, 2], [product.descriptionAr, 2], [product.specifications, 2], [product.specificationsAr, 2]
  ].filter(([value]) => typeof value === 'string' && value.trim()).map(([value, weight]) => [normalizeSearch(value), weight])
  let score = 0
  for (const term of terms) {
    let best = 0
    for (const [field, weight] of fields) {
      if (field.includes(term)) { best = Math.max(best, weight + (field.startsWith(term) ? 2 : 0)); continue }
      if (term.length >= 5 && field.split(/[\s,.;:!?/()\-]+/).some(word => oneEditApart(term, word))) best = Math.max(best, weight / 2)
    }
    if (!best) return -1
    score += best
  }
  return score
}

export function matchesProductSearch(product, query, categoryLabel = '') {
  return productSearchScore(product, query, categoryLabel) >= 0
}

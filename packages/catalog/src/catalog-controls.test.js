import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCatalogPrice, catalogPriceRange, sortCatalogProducts } from './index.js'

test('accepts grouped and localized prices and rejects ambiguous grouping', () => {
  assert.deepEqual(parseCatalogPrice('١٬٠٠٠٫٥٠'), { valid: true, value: 1000.5 })
  assert.deepEqual(parseCatalogPrice('100,000,000.00'), { valid: true, value: 100000000 })
  assert.deepEqual(catalogPriceRange('1,000.50', '۱۰۰۰'), { min: null, max: null, error: 'range' })
  for (const price of ['1,00', '10,,000', '١٬٢٣', '1,000.001', '100,000,000.01']) {
    assert.deepEqual(parseCatalogPrice(price), { valid: false, value: null })
  }
})

test('preserves tie order, keeps unknown values last, and ranks featured searches', () => {
  const items = [{ id: 'a', price: 200, rating: 2 }, { id: 'b' }, { id: 'c', price: 100, rating: 4 }, { id: 'd', price: 100, rating: 4 }]
  const ids = list => list.map(item => item.id)
  assert.deepEqual(ids(sortCatalogProducts(items, 'price-low')), ['c', 'd', 'a', 'b'])
  assert.deepEqual(ids(sortCatalogProducts(items, 'price-high')), ['a', 'c', 'd', 'b'])
  assert.deepEqual(ids(sortCatalogProducts(items, 'rating')), ['c', 'd', 'a', 'b'])
  assert.deepEqual(ids(sortCatalogProducts(items, 'featured', item => item.id === 'd' ? 1 : 0)), ['d', 'a', 'b', 'c'])
  assert.deepEqual(ids(items), ['a', 'b', 'c', 'd'])
})

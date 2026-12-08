import test from 'node:test'
import assert from 'node:assert/strict'
import { priceRange, matchesCatalogFilters } from './catalog-filters.mjs'

test('brand and inclusive Egyptian pound bounds narrow the catalog together', () => {
  const range = priceRange('١٬٠٠٠', '1500.50')
  assert.deepEqual(range, { valid: true, min: 1000, max: 1500.5 })
  assert.equal(matchesCatalogFilters({ brand: 'A', price: 1000 }, 'A', range), true)
  assert.equal(matchesCatalogFilters({ brand: 'A', price: 1500.5 }, 'A', range), true)
  assert.equal(matchesCatalogFilters({ brand: 'B', price: 1200 }, 'A', range), false)
  assert.equal(matchesCatalogFilters({ brand: 'A', price: 1501 }, 'A', range), false)
  assert.equal(matchesCatalogFilters({ brand: 'A', price: 0 }, '', priceRange('', '')), true)
})

test('invalid or reversed price ranges cannot silently broaden results', () => {
  for (const range of [priceRange('200', '100'), priceRange('-5', ''), priceRange('abc', ''), priceRange('1.001', '')]) {
    assert.equal(range.valid, false)
    assert.equal(matchesCatalogFilters({ brand: 'A', price: 100 }, '', range), false)
  }
})

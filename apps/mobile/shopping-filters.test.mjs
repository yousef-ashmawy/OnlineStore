import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePriceFilter, priceFilterState, matchesShoppingFilters } from './shopping-filters.mjs'

test('price limits accept English and Arabic numerals and reject invalid amounts', () => {
  assert.deepEqual(parsePriceFilter('  '), { value: null, valid: true })
  assert.deepEqual(parsePriceFilter('١٢٣٫٥٠'), { value: 123.5, valid: true })
  assert.deepEqual(parsePriceFilter('۱۲۳.۵۰'), { value: 123.5, valid: true })
  for (const value of ['-1', '1e3', '.', '1.234', 'abc', '100000000.01']) assert.equal(parsePriceFilter(value).valid, false)
  assert.equal(priceFilterState('200', '100').error, 'range')
})

test('brand and inclusive price constraints filter products independently', () => {
  const range = priceFilterState('100', '200')
  assert.equal(matchesShoppingFilters({brand: 'A', price: 100}, 'A', range), true)
  assert.equal(matchesShoppingFilters({brand: 'A', price: 200}, 'A', range), true)
  assert.equal(matchesShoppingFilters({brand: 'A', price: 201}, 'A', range), false)
  assert.equal(matchesShoppingFilters({brand: 'B', price: 150}, 'A', range), false)
  assert.equal(matchesShoppingFilters({brand: 'B', price: 150}, '', range), true)
  assert.equal(matchesShoppingFilters({brand: 'A', price: 150}, 'A', priceFilterState('oops', '')), false)
})

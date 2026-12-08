import test from 'node:test'
import assert from 'node:assert/strict'
import { matchesProductSearch } from './search.js'

test('search accepts English and Arabic terms, spacing, word order and Arabic letter variants', () => {
  const product = { name: 'Wireless headphones', nameAr: 'سماعات لاسلكية', brand: 'Example', category: 'electronics' }
  assert.equal(matchesProductSearch(product, ' HEADPHONES   wireless '), true)
  assert.equal(matchesProductSearch(product, 'لاسلكيه'), true)
  assert.equal(matchesProductSearch(product, 'الالكترونيات سماعات'), true)
  assert.equal(matchesProductSearch(product, 'headphons'), true)
  assert.equal(matchesProductSearch(product, 'headphoens'), true)
  assert.equal(matchesProductSearch(product, 'hea'), true)
  assert.equal(matchesProductSearch(product, 'xyz'), false)
  assert.equal(matchesProductSearch(product, 'shoes'), false)
  assert.equal(matchesProductSearch(product, '   '), true)
})

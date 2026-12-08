import test from 'node:test'
import assert from 'node:assert/strict'
import { formatEgyptPrice } from './egypt-price.js'

test('formats EGP amounts for English and Arabic consistently', () => {
  assert.equal(formatEgyptPrice(1299, 'en'), 'EGP 1,299')
  assert.equal(formatEgyptPrice(20.14, 'en'), 'EGP 20.14')
  assert.equal(formatEgyptPrice(1299, 'ar'), '١٬٢٩٩ ج.م')
  assert.equal(formatEgyptPrice(20.14, 'ar'), '٢٠٫١٤ ج.م')
})

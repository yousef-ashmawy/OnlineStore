import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSellerDeliveryFee } from './seller-delivery.mjs'

test('seller delivery fees accept localized grouped whole EGP, including free delivery', () => {
  assert.deepEqual(parseSellerDeliveryFee('٠'), { valid: true, value: 0 })
  assert.deepEqual(parseSellerDeliveryFee('١٬٠٠٠'), { valid: true, value: 1000 })
  assert.deepEqual(parseSellerDeliveryFee('1000000'), { valid: true, value: 1000000 })
})

test('empty, ambiguous, fractional or out-of-range values never become free delivery', () => {
  for (const input of ['', '1,00', '-1', '1.25', '1000001']) assert.deepEqual(parseSellerDeliveryFee(input), { valid: false, value: null })
})

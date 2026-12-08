import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCheckoutPhone, validCheckoutPhone } from './checkout-phone.mjs'

test('checkout accepts Arabic and Persian numerals as normalized phone numbers', () => {
  assert.equal(normalizeCheckoutPhone(' ٠١٠ ١٢٣٤-٥٦٧٨ '), '010 1234-5678')
  assert.equal(normalizeCheckoutPhone('+۲۰ (۱۰) ۱۲۳۴۵۶۷۸'), '+20 (10) 12345678')
  assert.equal(validCheckoutPhone('٠١٠١٢٣٤٥٦٧٨'), true)
  assert.equal(validCheckoutPhone('+۲۰ (۱۰) ۱۲۳۴۵۶۷۸'), true)
})

test('checkout rejects unsupported characters, short and excessively long numbers', () => {
  assert.equal(validCheckoutPhone('٠١٢٣٤٥'), false)
  assert.equal(validCheckoutPhone('01012345ext67'), false)
  assert.equal(validCheckoutPhone('1'.repeat(26)), false)
  assert.equal(validCheckoutPhone('01012345678'), true)
})

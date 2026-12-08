import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePhoneDigits } from './phone.mjs'

test('checkout accepts Egyptian and Persian digits without changing phone formatting', () => {
  assert.equal(normalizePhoneDigits('٠١٠١٢٣٤٥٦٧٨'), '01012345678')
  assert.equal(normalizePhoneDigits('+۲۰ (۱۲) ٣٤٥-٦٧٨٩'), '+20 (12) 345-6789')
  assert.equal(normalizePhoneDigits('+20 10-12345678'), '+20 10-12345678')
  assert.equal(normalizePhoneDigits(null), '')
})

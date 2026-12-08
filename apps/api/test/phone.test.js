import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePhone } from '../src/phone.js'

test('normalizes Arabic-Indic and Persian digits while retaining separators', () => {
  assert.equal(normalizePhone(' +٢٠ (١٠) ۱۲۳۴۵۶۷۸ '), '+20 (10) 12345678')
  assert.equal(normalizePhone('01012345678'), '01012345678')
  assert.equal(normalizePhone(null), null)
  // Invalid input is not silently stripped before the API validates it.
  assert.equal(normalizePhone('٠١٠abc'), '010abc')
})

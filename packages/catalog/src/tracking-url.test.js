import test from 'node:test'
import assert from 'node:assert/strict'
import { safeTrackingUrl } from './tracking-url.js'

test('only permits valid HTTPS shipment links without credentials', () => {
  assert.equal(safeTrackingUrl('https://courier.example/track?code=123'), 'https://courier.example/track?code=123')
  for (const value of ['', null, 'http://courier.example/track', 'javascript:alert(1)', 'https://user:pass@courier.example/', 'https://courier.example\\@evil.example/', 'https://courier.example\n.evil.example', 'https://' + 'a'.repeat(2049)]) {
    assert.equal(safeTrackingUrl(value), null)
  }
})

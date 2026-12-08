import test from 'node:test'
import assert from 'node:assert/strict'
import { administrationPortal } from './administration-portal.mjs'

test('mobile links administrators and active sellers to their role-specific portal', () => {
  assert.deepEqual(administrationPortal('http://127.0.0.1:4195', 'admin'), { kind: 'site', url: 'http://127.0.0.1:5189/admin.html' })
  assert.deepEqual(administrationPortal('https://shop.example.net', 'customer', 'active'), { kind: 'seller', url: 'https://shop.example.net/seller.html' })
  for (const status of [null, 'suspended']) assert.equal(administrationPortal('https://shop.example.net', 'customer', status), null)
  for (const origin of ['http://shop.example.net', 'https://shop.example.net/path', 'https://fake@shop.example.net']) assert.equal(administrationPortal(origin, 'admin'), null)
})

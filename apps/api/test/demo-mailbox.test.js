import test from 'node:test'
import assert from 'node:assert/strict'
import { renderDemoInbox } from '../scripts/demo-mailbox.js'

test('test inbox escapes messages and only links to valid local account actions', () => {
  const token = 'a'.repeat(64)
  const html = renderDemoInbox([{ to: '<script>alert(1)</script>', subject: 'Test', text: `http://127.0.0.1:5189/auth.html#action=verify&token=${token}` }, { to: 'x', text: 'http://127.0.0.1:5189/auth.html#action=verify&token=bad' }])
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(!html.includes('<script>'))
  assert.equal((html.match(/Open test account link/g) || []).length, 1)
  assert.ok(html.includes(`action=verify&amp;token=${token}`))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { showAdminTestPayouts } from './admin-test-payouts.js'

class FakeElement {
  constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; this.disabled = false; this.value = ''; this.attributes = {} }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = nodes }
  setAttribute(name, value) { this.attributes[name] = value }
}
const find = (node, predicate) => predicate(node) ? node : node.children.map(child => typeof child === 'object' && find(child, predicate)).find(Boolean)

test('changing a fulfillment ID discards an in-flight eligibility result', async () => {
  globalThis.document = { createElement: tag => new FakeElement(tag) }
  const container = new FakeElement('main'), error = new FakeElement('p'), writes = []
  let resolveEligibility
  const deferred = new Promise(resolve => { resolveEligibility = resolve })
  const request = async (path, options = {}) => {
    if (path === '/api/admin/test-services') return { payoutsEnabled: true, holdDays: 0 }
    if (path === '/api/admin/test-payouts' && options.method === 'POST') { writes.push(JSON.parse(options.body)); return { payout: {} } }
    if (path === '/api/admin/test-payouts') return { payouts: [] }
    if (path.endsWith('/first')) return deferred
    if (path.endsWith('/second')) return { eligible: true, reason: 'eligible' }
    throw Error('Unexpected request')
  }
  await showAdminTestPayouts({ request, container, error, isCurrent: () => true })
  const form = find(container, node => node.className === 'test-payout-form')
  const input = find(form, node => node.name === 'fulfillmentId')
  const check = find(form, node => node.textContent === 'Check eligibility')
  const record = find(form, node => node.textContent === 'Record test payout')
  input.value = 'first'; const pending = form.onsubmit({ preventDefault() {} })
  input.value = 'second'; input.oninput()
  resolveEligibility({ eligible: true, reason: 'eligible' }); await pending
  assert.equal(record.disabled, true); assert.equal(check.disabled, false); assert.deepEqual(writes, [])
  await form.onsubmit({ preventDefault() {} }); assert.equal(record.disabled, false)
  await record.onclick(); assert.deepEqual(writes, [{ fulfillmentId: 'second' }])
})

test('disabled test service never requests or records payouts', async () => {
  globalThis.document = { createElement: tag => new FakeElement(tag) }
  const container = new FakeElement('main'), error = new FakeElement('p'), paths = []
  await showAdminTestPayouts({ request: async path => { paths.push(path); return { payoutsEnabled: false, holdDays: 30 } }, container, error, isCurrent: () => true })
  assert.deepEqual(paths, ['/api/admin/test-services'])
  assert.ok(find(container, node => node.textContent.includes('disabled')))
})

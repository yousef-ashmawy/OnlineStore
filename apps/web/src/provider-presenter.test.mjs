import test from 'node:test'
import assert from 'node:assert/strict'
import { presentProviderReadiness } from './provider-presenter.mjs'

test('provider configuration stays explicitly unverified and ignores unexpected data', () => {
  const result = presentProviderReadiness({ providers: [
    { id: 'paymob', status: 'configured', mode: 'test', secret: 'private-value', checks: [{ id: 'test_mode', ok: true }, { id: 'secret-key', ok: true }] },
    { id: 'untrusted-name', status: 'configured', mode: 'production' }
  ] })
  assert.deepEqual(result, [{ name: 'Paymob', status: 'Configured (unverified)', mode: 'Test settings', checks: [{ label: 'Paymob test mode selected', result: 'Yes', ok: true }] }])
  assert.equal(JSON.stringify(result).includes('private-value'), false)
})

test('invalid readiness responses cannot be presented as configured', () => {
  assert.throws(() => presentProviderReadiness({}), /unavailable/)
  assert.equal(presentProviderReadiness({ providers: [{ id: 'email', status: 'new-status', checks: [] }] })[0].status, 'Unknown')
})

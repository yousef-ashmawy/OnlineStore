import test from 'node:test'
import assert from 'node:assert/strict'
import { paymobConfig, providerReadiness } from '../src/provider-readiness.js'

const byId = result => Object.fromEntries(result.providers.map(provider => [provider.id, provider]))

test('reports provider configuration without claiming that accounts are verified', () => {
  const empty = byId(providerReadiness({}))
  assert.equal(empty.paymob.status, 'disabled')
  assert.equal(empty.bosta.status, 'disabled')
  assert.equal(empty.email.status, 'incomplete')
  assert.equal(empty.database.status, 'incomplete')
  assert.equal(empty.hosting.status, 'incomplete')
  for (const provider of Object.values(empty)) assert.equal(provider.verification, 'not_checked')

  const env = { NODE_ENV:'production', DATABASE_URL:'postgresql://sentinel-db-user:sentinel-db-pass@db.invalid/store', NOOR_PUBLIC_URL:'https://sentinel-store.invalid', NOOR_CORS_ORIGIN:'https://sentinel-store.invalid', NOOR_PAYMOB_MODE:'test', NOOR_PAYMOB_SECRET_KEY:'egy_sk_test_sentinel-secret', NOOR_PAYMOB_PUBLIC_KEY:'egy_pk_test_sentinel-public', NOOR_PAYMOB_HMAC_SECRET:'sentinel-hmac', NOOR_PAYMOB_INTEGRATION_ID:'42', NOOR_BOSTA_ENABLED:'true', NOOR_BOSTA_API_KEY:'sentinel-bosta', NOOR_SMTP_HOST:'sentinel-smtp.invalid', NOOR_SMTP_USER:'sentinel-user', NOOR_SMTP_PASSWORD:'sentinel-password', NOOR_MAIL_FROM:'sentinel@example.test' }
  const response = providerReadiness(env), configured = byId(response)
  for (const provider of Object.values(configured)) { assert.equal(provider.status, 'configured'); assert.equal(provider.verification, 'not_checked') }
  assert.equal(configured.paymob.mode, 'test')
  assert.equal(configured.bosta.mode, 'production')
  assert.ok(!JSON.stringify(response).includes('sentinel'))
  assert.ok(configured.paymob.checks.every(check => check.ok))
})

test('live Paymob requires production and matching credentials', () => {
  const env = { NOOR_PAYMOB_MODE:'live', NOOR_PAYMOB_SECRET_KEY:'egy_sk_live_example', NOOR_PAYMOB_PUBLIC_KEY:'egy_pk_live_example', NOOR_PAYMOB_HMAC_SECRET:'secret', NOOR_PAYMOB_INTEGRATION_ID:'42', NOOR_PUBLIC_URL:'https://example.test', NOOR_BOSTA_ENABLED:'true' }
  assert.equal(paymobConfig(env), null)
  const providers = byId(providerReadiness(env))
  assert.equal(providers.paymob.status, 'incomplete')
  assert.equal(providers.paymob.mode, 'production')
  assert.equal(providers.bosta.status, 'incomplete')
  assert.equal(byId(providerReadiness({ ...env, NOOR_PAYMOB_MODE:'test' })).paymob.status, 'incomplete')
  assert.equal(paymobConfig({ ...env, NODE_ENV:'production' })?.mode, 'live')
  assert.equal(byId(providerReadiness({ NOOR_SMTP_HOST:'example.test', NOOR_SMTP_USER:'u', NOOR_SMTP_PASSWORD:'p', NOOR_MAIL_FROM:'store@example.test', NOOR_PUBLIC_URL:'https://example.test', NOOR_SMTP_PORT:'not-a-port' })).email.status, 'incomplete')
})

test('explicit local Paymob simulation cannot load in production', () => {
  const env = {
    NODE_ENV:'development', NOOR_POSTGRES_PREVIEW:'true', NOOR_HOST:'127.0.0.1',
    NOOR_PUBLIC_URL:'http://127.0.0.1:5189', NOOR_DEMO_PAYMOB:'true',
  }
  assert.equal(byId(providerReadiness(env)).paymob.mode, 'simulation')
  assert.equal(byId(providerReadiness({ ...env, NODE_ENV:'production' })).paymob.status, 'disabled')
})

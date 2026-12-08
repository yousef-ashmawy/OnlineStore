import { mailConfig } from './postgres-auth-links.js'
import { demoPaymobConfig } from './demo-paymob.js'

export function paymobConfig(env = process.env) {
  const { NOOR_PAYMOB_MODE: mode, NOOR_PAYMOB_SECRET_KEY: secretKey, NOOR_PAYMOB_PUBLIC_KEY: publicKey, NOOR_PAYMOB_HMAC_SECRET: hmacSecret, NOOR_PUBLIC_URL: publicUrl } = env
  const integrationId = Number(env.NOOR_PAYMOB_INTEGRATION_ID)
  if (!['test','live'].includes(mode) || (mode === 'live' && env.NODE_ENV !== 'production') ||
      !matchingKeys(mode, secretKey, publicKey) || !hmacSecret?.trim() || !Number.isSafeInteger(integrationId) || integrationId < 1) return null
  const origin = httpsOrigin(publicUrl)
  return origin ? { mode, secretKey, publicKey, hmacSecret, integrationId, origin } : null
}

function matchingKeys(mode, secretKey, publicKey) {
  const prefix = kind => new RegExp(`^(?:egy_)?${kind}_?${mode}_?[A-Za-z0-9_-]+$`)
  return prefix('sk').test(secretKey || '') && prefix('pk').test(publicKey || '')
}

export function checkoutPaymentConfig(env = process.env) {
  return demoPaymobConfig(env) || paymobConfig(env)
}

function httpsOrigin(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null } catch { return null }
}

// Reports configuration only. It never echoes environment values or connects
// to providers, and a configured status is not a provider health check.
export function providerReadiness(env = process.env) {
  const publicOrigin = httpsOrigin(env.NOOR_PUBLIC_URL)
  const corsOrigin = httpsOrigin(env.NOOR_CORS_ORIGIN)
  const corsMatches = !!publicOrigin && publicOrigin === corsOrigin && corsOrigin === env.NOOR_CORS_ORIGIN
  const simulated = !!demoPaymobConfig(env)
  const mode = simulated ? 'simulation' : env.NOOR_PAYMOB_MODE
  const keysReady = (mode === 'test' || mode === 'live') && matchingKeys(mode, env.NOOR_PAYMOB_SECRET_KEY, env.NOOR_PAYMOB_PUBLIC_KEY) && !!env.NOOR_PAYMOB_HMAC_SECRET
  const integration = Number(env.NOOR_PAYMOB_INTEGRATION_ID)
  const integrationPresent = Number.isSafeInteger(integration) && integration > 0
  const paymob = !!paymobConfig(env)
  const bostaEnabled = env.NOOR_BOSTA_ENABLED === 'true'
  const bostaKey = !!env.NOOR_BOSTA_API_KEY
  const smtp = mailConfig(env)
  const smtpConfigured = !!smtp && Number.isInteger(smtp.port) && smtp.port > 0 && smtp.port <= 65535
  const database = !!env.DATABASE_URL || !!(env.PGHOST && env.PGDATABASE && env.PGUSER && env.PGPASSWORD)
  const production = env.NODE_ENV === 'production'
  const check = (id, ok) => ({ id, ok: !!ok })
  const provider = (id, status, mode, checks) => ({ id, status, mode, checks, verification: 'not_checked' })
  return { providers: [
    provider('paymob', simulated ? 'configured' : !['test','live'].includes(mode) ? 'disabled' : paymob ? 'configured' : 'incomplete',
      simulated ? 'simulation' : mode === 'live' ? 'production' : mode === 'test' ? 'test' : 'unknown',
      simulated ? [check('local_simulation', true)] : [check('matching_payment_keys', keysReady), check('integration_present', integrationPresent), check('public_https', !!publicOrigin)]),
    provider('bosta', !bostaEnabled ? 'disabled' : bostaKey ? 'configured' : 'incomplete', bostaEnabled ? 'production' : 'unknown', [check('enabled', bostaEnabled), check('key_present', bostaKey)]),
    provider('email', smtpConfigured ? 'configured' : 'incomplete', 'unknown', [check('smtp_configured', smtpConfigured), check('public_url_present', !!env.NOOR_PUBLIC_URL)]),
    provider('database', database ? 'configured' : 'incomplete', 'not_applicable', [check('connection_configured', database)]),
    provider('hosting', production && publicOrigin && corsMatches ? 'configured' : 'incomplete', production ? 'production' : 'development', [check('production_environment', production), check('public_https', !!publicOrigin), check('matching_cors', corsMatches)])
  ] }
}

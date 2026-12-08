// Turn the non-secret administrator readiness contract into customer-readable labels.
// A configuration check is never evidence that a provider or live transaction works.
const providerNames = { paymob: 'Paymob', bosta: 'Bosta', email: 'Email (SMTP)', database: 'PostgreSQL', hosting: 'Hosting' }
const statuses = { configured: 'Configured (unverified)', incomplete: 'Incomplete', disabled: 'Disabled', unsupported: 'Unsupported' }
const modes = { test: 'Test settings', simulation: 'Local simulation', production: 'Production settings', development: 'Development settings', unknown: 'Mode not specified', not_applicable: 'Not applicable' }
const checkNames = {
  test_mode: 'Paymob test mode selected', test_keys_present: 'Test keys and callback secret provided', matching_payment_keys: 'Mode-specific keys and callback secret provided',
  local_simulation: 'Local test checkout enabled', integration_present: 'Payment integration ID provided',
  public_https: 'Public HTTPS address configured', enabled: 'Bosta enabled', key_present: 'Bosta key provided',
  smtp_configured: 'SMTP settings provided', public_url_present: 'Public address configured', connection_configured: 'Database settings provided',
  production_environment: 'Production environment selected', matching_cors: 'Allowed origin matches public address'
}
export function presentProviderReadiness(data) {
  if (!Array.isArray(data?.providers)) throw Error('Provider status is unavailable.')
  return data.providers.flatMap(provider => {
    if (!provider || !Object.hasOwn(providerNames, provider.id)) return []
    const checks = Array.isArray(provider.checks) ? provider.checks.flatMap(check =>
      check && Object.hasOwn(checkNames, check.id) && typeof check.ok === 'boolean'
        ? [{ label: checkNames[check.id], result: check.ok ? 'Yes' : 'No', ok: check.ok }] : []) : []
    return [{ name: providerNames[provider.id], status: statuses[provider.status] || 'Unknown', mode: modes[provider.mode] || 'Mode not specified', checks }]
  })
}

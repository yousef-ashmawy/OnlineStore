import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { transactionMessage } from './providers/paymob.js'

const signingSecret = randomBytes(32).toString('hex')
const tokenPattern = /^[a-f0-9]{64}$/

export function demoPaymobConfig(env = process.env) {
  if (env.NODE_ENV === 'production' || env.NOOR_POSTGRES_PREVIEW !== 'true' ||
      env.NOOR_HOST !== '127.0.0.1' || env.NOOR_DEMO_PAYMOB !== 'true') return null
  const origin = env.NOOR_PUBLIC_URL
  if (!/^http:\/\/127\.0\.0\.1:(5189|5199)$/.test(origin || '')) return null
  return { mode: 'simulation', integrationId: 1, hmacSecret: signingSecret, origin }
}

export function createDemoPaymobIntention() {
  const orderId = 1000000000000 + randomInt(1, 2 ** 47)
  return { orderId, clientSecret: randomBytes(32).toString('hex') }
}

export function demoCheckoutNonce(token, config) {
  return createHmac('sha256', config.hmacSecret).update('local-checkout:' + token).digest('hex')
}

export function validDemoCheckoutNonce(token, value, config) {
  return tokenPattern.test(token) && typeof value === 'string' && tokenPattern.test(value) &&
    timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(demoCheckoutNonce(token, config), 'hex'))
}

export async function lookupDemoCheckout(pool, token) {
  if (!tokenPattern.test(token)) return null
  const { rows: [attempt] } = await pool.query(`
    SELECT p.* FROM paymob_attempts p JOIN orders o ON o.id=p.order_id
    WHERE p.provider_mode='simulation' AND o.payment_mode='simulation' AND o.status='pending'
      AND p.client_secret=$1 AND p.state IN ('ready','failed') AND p.expires_at>$2
  `, [token, new Date().toISOString()])
  return attempt || null
}

export function signedDemoTransaction(attempt, approved, config) {
  const providerOrderId = Number(attempt.provider_order_id)
  const obj = {
    amount_cents: Number(attempt.amount_piasters), created_at: attempt.created_at, currency: 'EGP',
    error_occured: false, has_parent_transaction: false, id: providerOrderId * 2 + Number(approved),
    integration_id: config.integrationId, is_3d_secure: true, is_auth: false, is_capture: false,
    is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: providerOrderId },
    owner: 1, pending: false, source_data: { pan: '0000', sub_type: 'test', type: 'card' }, success: approved,
  }
  const signature = createHmac('sha512', config.hmacSecret).update(transactionMessage(obj)).digest('hex')
  return { body: { type: 'TRANSACTION', obj }, signature }
}

export function demoCheckoutHtml(attempt, result, nonce) {
  const finished = result === 'approved' || result === 'expired'
  const heading = {
    approved: 'Test payment approved', declined: 'Test payment declined', expired: 'Test payment session expired',
  }[result] || 'Test Paymob checkout'
  const amount = Number(attempt?.amount_piasters)
  const controls = finished ? '' : `
    <p class="total">EGP ${(amount / 100).toFixed(2)}</p>
    <form method="post">
      <input type="hidden" name="nonce" value="${nonce}">
      <button name="result" value="approve">Approve test payment</button>
      <button name="result" value="decline" class="secondary">Decline test payment</button>
    </form>`
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>${heading} · Zanqela</title>
  <style>body{margin:0;padding:32px 16px;background:#f6f8fc;color:#17233c;font:16px/1.5 system-ui}
  main{max-width:420px;margin:6vh auto;background:white;border:1px solid #dfe5f0;padding:24px;border-radius:14px}
  h1{font-size:24px;margin-top:8px}.total{font-weight:700;font-size:22px}
  form{display:grid;gap:12px;margin:20px 0}button{padding:12px;font:inherit;border:1px solid #2050c4;border-radius:8px;background:#2050c4;color:white}
  .secondary{background:white;color:#2050c4}a{color:#2050c4}</style>
  <main><strong>Zanqela · Simulation</strong><h1>${heading}</h1>
  <p>This checkout uses a test transaction. Card details are unnecessary.</p>${controls}
  <p><a href="/#payment-return">Return to the Zanqela website</a></p>
  <p>If you came from the mobile app, switch back to Zanqela to refresh the order.</p></main></html>`
}

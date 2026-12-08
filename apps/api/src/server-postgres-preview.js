// PostgreSQL API. Production requires an explicitly migrated database and HTTPS configuration.
import express from 'express'
import pg from 'pg'
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { createEgyptOrder, CheckoutConflict } from './postgres-checkout.js'
import { priceEgyptCart, readEgyptCart, validCartItems } from './egypt-cart.js'
import { getDeliveryRate, saveDeliveryRate } from './postgres-delivery-rates.js'
import { cancelOrder, requestReturn, OrderActionError } from './postgres-orders.js'
import { mailConfig, issueAuthLink, verifyEmail, resetPassword, AuthLinkError } from './postgres-auth-links.js'
import { changeOrderStatus, reviewReturn, saveShipment, saveProduct, simulateDemoDelivery, simulateDemoReturnApproval, AdminActionError } from './postgres-admin.js'
import { deliverPendingNotifications } from './postgres-notifications.js'
import { bookBosta, reconcileBosta } from './postgres-bosta.js'
import { startPaymob, processPaymobCallback } from './postgres-paymob.js'
import { createLegacyOrder, LegacyOrderError } from './postgres-legacy-orders.js'
import { verifySchema } from './postgres-schema.js'
import { normalizePhone } from './phone.js'
import { checkoutPaymentConfig, paymobConfig, providerReadiness } from './provider-readiness.js'
import { demoCheckoutHtml, demoCheckoutNonce, demoPaymobConfig, lookupDemoCheckout, signedDemoTransaction, validDemoCheckoutNonce } from './demo-paymob.js'
import { listSellers, approveSeller, setSellerStatus, getSeller, listSellerProducts, saveSellerProduct } from './postgres-sellers.js'
import { listSellerFulfillments, listOrderSellerFulfillments, listCustomerSellerShipments, changeSellerFulfillment } from './postgres-seller-fulfillment.js'
import { testServiceSettings, listTestBookings, bookTestCourier, getTestPayoutEligibility, listTestPayouts, recordTestPayout } from './postgres-seller-test-services.js'
import { sellerBostaConfig, sellerBostaCapabilities, getSellerBostaLocation, setSellerBostaLocation, listSellerBostaBookings, listSiteSellerBostaBookings, bookSellerBosta, reconcileSellerBosta, verifySellerBostaStatus } from './postgres-seller-bosta.js'
import { platformBostaTrackingForAdmin, sellerBostaTrackingConfig, sellerBostaTrackingForAdmin, startBostaTracking, syncBostaTracking } from './postgres-seller-bosta-tracking.js'
import { getShipmentAllocations, reviewShipmentAllocations } from './shipment-allocations.js'
import { getPlatformFulfillment, updatePlatformFulfillment } from './postgres-platform-fulfillment.js'
import { listSellerPayouts, payoutSettingsForAdmin, prepareSellerPayout, reconcileSellerPayout, sellerPayoutSettings, sendSellerPayout } from './postgres-seller-payouts.js'

const isProduction = process.env.NODE_ENV === 'production'
const demoFulfillment = !isProduction && process.env.NOOR_POSTGRES_PREVIEW === 'true' && process.env.NOOR_DEMO_FULFILLMENT === 'true' && process.env.NOOR_HOST === '127.0.0.1'
if (!isProduction && process.env.NOOR_POSTGRES_PREVIEW !== 'true') throw Error('Set NOOR_POSTGRES_PREVIEW=true for the development PostgreSQL API')
if (isProduction) {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL is required in production')
  if (process.env.NOOR_DEMO_CATALOG === 'true') throw Error('Demo catalog must not be enabled in production')
  let publicUrl, cors
  try { publicUrl = new URL(process.env.NOOR_PUBLIC_URL); cors = new URL(process.env.NOOR_CORS_ORIGIN) } catch { throw Error('Production public URL and CORS origin are required') }
  if (publicUrl.protocol !== 'https:' || cors.protocol !== 'https:' || cors.origin !== process.env.NOOR_CORS_ORIGIN || publicUrl.origin !== cors.origin || publicUrl.username || publicUrl.password) throw Error('Production public URL and CORS origin must match over HTTPS')
}
if (!process.env.DATABASE_URL && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER && process.env.PGPASSWORD)) throw Error('PostgreSQL connection configuration is required')
const pool = new pg.Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {})
const bostaTracking = sellerBostaTrackingConfig()
if (isProduction) {
  await verifySchema(pool)
  if ((await pool.query("SELECT 1 FROM settings WHERE key='demo_catalog_seeded' LIMIT 1")).rowCount) throw Error('Demo catalog data must not be used in production')
}
const app = express()
if (process.env.NOOR_TRUST_PROXY_HOPS) {
  if (process.env.NOOR_TRUST_PROXY_HOPS !== '1') throw Error('Only one trusted reverse proxy hop is supported')
  app.set('trust proxy', 1)
}
app.use((req, res, next) => {
  const origin = process.env.NOOR_CORS_ORIGIN
  if (origin && req.get('Origin') === origin) { res.set('Access-Control-Allow-Origin', origin); res.vary('Origin'); res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key'); res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS') }
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})
app.use(express.json({ limit: '16kb' }))
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
const hashToken = value => createHash('sha256').update(value).digest('hex')
const scrypt = promisify(scryptCallback)
const authLimit = wrap(async (req, res, next) => {
  const now = Date.now(), key = hashToken(req.ip || 'unknown')
  const result = await pool.query('INSERT INTO auth_attempts (key,count,expires_at) VALUES ($1,1,$2) ON CONFLICT (key) DO UPDATE SET count=CASE WHEN auth_attempts.expires_at <= $3 THEN 1 ELSE auth_attempts.count+1 END, expires_at=CASE WHEN auth_attempts.expires_at <= $3 THEN $2 ELSE auth_attempts.expires_at END RETURNING count', [key, now + 15 * 60000, now])
  if (result.rows[0].count > 30) return res.status(429).json({ error: 'Too many attempts. Try again later.' })
  next()
})
const safeUser = user => ({ id: user.id, email: user.email, name: user.name, role: user.role, emailVerified: !!user.email_verified, deliveryAddress: user.delivery_address || '' })
const validPassword = password => typeof password === 'string' && password.length >= 12 && Buffer.byteLength(password) <= 256
const customerShape = customer => customer && typeof customer.name === 'string' && customer.name.trim() && customer.name.length <= 120 && typeof customer.email === 'string' && customer.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) && typeof customer.address === 'string' && customer.address.trim() && customer.address.length <= 500 && typeof customer.phone === 'string' && /^[+0-9 ()-]{7,25}$/.test(customer.phone.trim()) && customer.phone.replace(/\D/g, '').length >= 7
async function newSession(user) { const token = randomBytes(32).toString('hex'); await pool.query('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)', [hashToken(token), user.id, Date.now() + 7 * 86400000]); return { token, user: safeUser(user) } }
const requireUser = wrap(async (req, res, next) => { const token = (req.get('Authorization') || '').replace(/^Bearer /, ''); if (!/^[a-f0-9]{64}$/.test(token)) return res.status(401).json({ error: 'Please sign in.' }); const user = (await pool.query('SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=$1 AND sessions.expires_at>$2', [hashToken(token), Date.now()])).rows[0]; if (!user) return res.status(401).json({ error: 'Please sign in.' }); req.user = user; next() })
function product(row) { return { ...JSON.parse(row.data), stock: row.stock, active: !!row.active, seller: row.public_seller_id ? { id: row.public_seller_id, name: row.public_seller_name } : null } }
const sellable = "NOT EXISTS (SELECT 1 FROM seller_products sp JOIN seller_accounts s ON s.id=sp.seller_id WHERE sp.product_id=products.id AND s.status<>'active')"
function settings() { const fee = Number(process.env.NOOR_EGYPT_DELIVERY_EGP ?? 50), vat = Number(process.env.NOOR_EGYPT_DELIVERY_VAT_BPS ?? 1400); if (!Number.isSafeInteger(fee) || fee < 0 || fee > 1000000 || !Number.isSafeInteger(vat) || vat < 0 || vat > 10000) throw Error('Invalid Egypt checkout configuration'); return { fee, vat } }
async function quote(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50 || new Set(items.map(i => i?.productId)).size !== items.length) throw Error('Your bag is empty or invalid.')
  if (!validCartItems(items)) throw Error('Invalid product or quantity.')
  const rows = await readEgyptCart(pool, items.map(item => item.productId))
  const { fee, vat } = settings()
  const payment = checkoutPaymentConfig()
  return priceEgyptCart(items, rows, {
    feeEgp: fee, deliveryVatBps: vat,
    paymentMethods: payment ? ['cash_on_delivery', 'paymob'] : ['cash_on_delivery'],
    paymentMode: payment?.mode,
  })
}
async function publicOrder(o) {
  const request = (await pool.query('SELECT id,reason,status,created_at FROM return_requests WHERE order_id=$1', [o.id])).rows[0]
  const q = o.egypt_quote && JSON.parse(o.egypt_quote)
  const payment = o.payment_method === 'paymob' ? (await pool.query(
    'SELECT state, provider_mode, integration_id, expires_at, client_secret IS NOT NULL AS has_session FROM paymob_attempts WHERE order_id=$1', [o.id]
  )).rows[0] : null
  const paymentMode = o.payment_method === 'paymob' ? (o.payment_mode ?? 'test') : null
  const paymentConfig = paymentMode ? checkoutPaymentConfig() : null
  const paymentCanResume = o.status === 'pending' && !!paymentConfig && paymentMode === paymentConfig.mode &&
    (!payment || (payment.has_session && payment.provider_mode === paymentMode && Number(payment.integration_id) === paymentConfig.integrationId &&
      ['ready', 'failed'].includes(payment.state) && (payment.expires_at ? Date.parse(payment.expires_at) > Date.now() : payment.state === 'ready')))
  const sellerShipments = q && (o.payment_method === 'cash_on_delivery' || payment?.state === 'paid') ? await listCustomerSellerShipments(pool, o.id) : []
  const platformShipment = q ? await getPlatformFulfillment(pool,o.id) : null
  const simulated = demoFulfillment && (await pool.query("SELECT 1 FROM audit_log WHERE action='demo.delivery_simulated' AND target=$1", [o.id])).rowCount > 0
  return { id: o.id, items: JSON.parse(o.items), subtotal: Number(o.subtotal), currency: q ? 'EGP' : 'AED', ...(q ? { quote: q, sellerShipments, platformShipment } : {}), shipment: o.shipment ? JSON.parse(o.shipment) : null, returnRequest: request ? { id: request.id, reason: request.reason, status: request.status, createdAt: request.created_at } : null, status: o.status, paymentMethod: o.payment_method, paymentStatus: payment?.state || (o.payment_method === 'paymob' ? 'not_started' : null), ...(paymentMode ? { paymentMode, paymentCanResume } : {}), ...(simulated ? { demoDeliverySimulated:true } : {}), createdAt: o.created_at }
}
app.get('/api/health', wrap(async (_, res) => { try { await pool.query('SELECT 1'); res.json({ ok: true, ...(isProduction ? {} : { preview: true }) }) } catch { res.status(503).json({ ok: false }) } }))
app.get('/api/demo/capabilities', (_, res) => { res.set('Cache-Control', 'no-store').json({ deliverySimulation: demoFulfillment, returnApprovalSimulation: demoFulfillment }) })
app.post('/api/auth/register', authLimit, wrap(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '', name = typeof req.body?.name === 'string' ? req.body.name.trim() : '', password = req.body?.password
  if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validPassword(password)) return res.status(400).json({ error: 'Enter a name, valid email and password of at least 12 characters.' })
  const salt = randomBytes(16).toString('hex'), hash = (await scrypt(password, salt, 64)).toString('hex')
  let user
  try { user = (await pool.query("INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'customer',$5) RETURNING *", [randomUUID(), email, name, `${salt}:${hash}`, new Date().toISOString()])).rows[0] } catch (err) { if (err.code === '23505') return res.status(409).json({ error: 'Account already exists.' }); throw err }
  res.status(201).json(await newSession(user))
}))
app.post('/api/auth/login', authLimit, wrap(async (req, res) => { const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '', password = req.body?.password; if (typeof password !== 'string' || Buffer.byteLength(password) > 256) return res.status(401).json({ error: 'Invalid credentials.' }); const user = (await pool.query('SELECT * FROM users WHERE email=$1', [email])).rows[0]; if (!user) return res.status(401).json({ error: 'Invalid credentials.' }); const [salt, hash] = user.password_hash.split(':'), actual = await scrypt(password, salt, 64), expected = Buffer.from(hash, 'hex'); if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ error: 'Invalid credentials.' }); res.json(await newSession(user)) }))
app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: safeUser(req.user) }))
app.patch('/api/auth/me', requireUser, wrap(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '', address = typeof req.body?.deliveryAddress === 'string' ? req.body.deliveryAddress.trim() : null
  if (!name || name.length > 120 || address === null || address.length > 500) return res.status(400).json({ error: 'Enter a name of up to 120 characters and an address of up to 500 characters.' })
  const user = (await pool.query('UPDATE users SET name=$1,delivery_address=$2 WHERE id=$3 RETURNING *', [name, address, req.user.id])).rows[0]
  res.json({ user: safeUser(user) })
}))
app.post('/api/auth/logout', requireUser, wrap(async (req, res) => { await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(req.get('Authorization').slice(7))]); res.sendStatus(204) }))
app.post('/api/auth/verification/request', requireUser, authLimit, wrap(async (req, res) => {
  if (req.user.email_verified) return res.json({ message: 'Email is already verified.' })
  const config = mailConfig(); if (!config) return res.status(503).json({ error: 'Email service is not configured.' })
  try { await issueAuthLink(pool, req.user, 'verify', config); res.json({ message: 'Check your email for a verification link.' }) } catch (err) { console.error('Verification email failed:', err.message); res.status(503).json({ error: 'Unable to send email. Try again later.' }) }
}))
app.post('/api/auth/password/request', authLimit, wrap(async (req, res) => {
  const config = mailConfig(); if (!config) return res.status(503).json({ error: 'Email service is not configured.' })
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
  const user = (await pool.query('SELECT * FROM users WHERE email=$1', [email])).rows[0]
  if (user) try { await issueAuthLink(pool, user, 'reset', config) } catch (err) { console.error('Password reset email failed:', err.message) }
  res.json({ message: 'If the account exists, a reset link has been sent.' })
}))
app.post('/api/auth/verify', authLimit, wrap(async (req, res) => { try { await verifyEmail(pool, req.body?.token); res.json({ message: 'Email verified. You can return to the store.' }) } catch (err) { if (err instanceof AuthLinkError) return res.status(400).json({ error: err.message }); throw err } }))
app.post('/api/auth/password/reset', authLimit, wrap(async (req, res) => { try { await resetPassword(pool, req.body?.token, req.body?.password); res.json({ message: 'Password changed. Please sign in again.' }) } catch (err) { if (err instanceof AuthLinkError) return res.status(400).json({ error: err.message }); throw err } }))
app.get('/api/products', wrap(async (_, res) => res.json((await pool.query('SELECT * FROM products WHERE active=1 AND NOT EXISTS (SELECT 1 FROM seller_products sp WHERE sp.product_id=products.id)')).rows.map(product))))
app.get('/api/egypt/products', wrap(async (_, res) => { const products = (await pool.query(`SELECT products.*,s.id AS public_seller_id,s.name AS public_seller_name FROM products LEFT JOIN seller_products sp ON sp.product_id=products.id LEFT JOIN seller_accounts s ON s.id=sp.seller_id WHERE products.active=1 AND ${sellable}`)).rows.map(product).filter(p => Number.isSafeInteger(p.egpPrice) && p.egpPrice > 0).map(p => ({ ...p, price: p.egpPrice, oldPrice: null, currency: 'EGP' })); res.json(products) }))
app.post('/api/egypt/quote', wrap(async (req, res) => { try { res.json(await quote(req.body?.items)) } catch (err) { res.status(400).json({ error: err.message }) } }))
app.post('/api/egypt/orders', requireUser, wrap(async (req, res) => {
  const { items, expectedQuote } = req.body || {}, key = req.get('Idempotency-Key')
  const originalCustomer = req.body?.customer
  const customer = originalCustomer && typeof originalCustomer === 'object' ? { ...originalCustomer, phone: normalizePhone(originalCustomer.phone) } : originalCustomer
  if (!customerShape(customer)) return res.status(400).json({ error: 'Enter a valid name, email, phone number and address.' })
  const payment = checkoutPaymentConfig()
  const paymentMethod = req.body?.paymentMethod || 'cash_on_delivery'
  const paymentMethods = payment ? ['cash_on_delivery', 'paymob'] : ['cash_on_delivery']
  if (!paymentMethods.includes(paymentMethod)) return res.status(400).json({ error: 'Payment method is unavailable.' })
  if (!key || !/^[a-zA-Z0-9-]{1,128}$/.test(key)) return res.status(400).json({ error: 'A valid idempotency key is required.' })
  const { fee, vat } = settings()
  try { const result = await createEgyptOrder(pool, { userId: req.user.id, idempotencyKey: key, customer, items, expectedQuote, paymentMethod, feeEgp: fee, deliveryVatBps: vat, paymentMethods, paymentMode: payment?.mode, productionCheckout: isProduction && (paymentMethod === 'cash_on_delivery' || payment?.mode === 'live') }); res.status(result.created ? 201 : 200).json(await publicOrder(result.order)) } catch (err) { if (err instanceof CheckoutConflict) return res.status(409).json({ error: err.message }); if (err.message === 'Invalid items') return res.status(400).json({ error: 'Invalid product or quantity.' }); throw err }
}))
app.post('/api/my/orders/:id/paymob', requireUser, wrap(async (req, res) => { try { const config = checkoutPaymentConfig(); const checkoutUrl = await startPaymob(pool, req.user.id, req.params.id, config); res.set('Cache-Control', 'no-store'); res.json({ checkoutUrl, paymentMode: config.mode }) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.post('/api/paymob/callback', wrap(async (req, res) => { try { await processPaymobCallback(pool, req.body, req.query.hmac, paymobConfig()); res.sendStatus(200) } catch (err) { if (err instanceof AdminActionError) return res.sendStatus(err.status); throw err } }))
const demoPaymob = demoPaymobConfig()
if (demoPaymob) {
  const localCheckout = (req, res, next) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return res.sendStatus(404)
    if (req.method === 'POST') {
      const origin = req.get('Origin')
      if ((origin && origin !== 'null' && origin !== demoPaymob.origin) || req.get('Sec-Fetch-Site') === 'cross-site') return res.sendStatus(403)
    }
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" })
    next()
  }
  const localPath = '/api/demo/paymob-checkout/:token'
  app.get(localPath, localCheckout, wrap(async (req, res) => {
    const attempt = await lookupDemoCheckout(pool, req.params.token)
    res.status(attempt ? 200 : 410).type('html').send(demoCheckoutHtml(attempt, attempt ? 'open' : 'expired', demoCheckoutNonce(req.params.token, demoPaymob)))
  }))
  app.post(localPath, localCheckout, express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 2 }), wrap(async (req, res) => {
    const choice = req.body?.result
    if (!['approve','decline'].includes(choice)) return res.sendStatus(400)
    if (!validDemoCheckoutNonce(req.params.token, req.body?.nonce, demoPaymob)) return res.sendStatus(403)
    const attempt = await lookupDemoCheckout(pool, req.params.token)
    if (!attempt) return res.status(410).type('html').send(demoCheckoutHtml(null, 'expired'))
    const approved = choice === 'approve'
    const { body, signature } = signedDemoTransaction(attempt, approved, demoPaymob)
    await processPaymobCallback(pool, body, signature, demoPaymob)
    res.type('html').send(demoCheckoutHtml(attempt, approved ? 'approved' : 'declined', demoCheckoutNonce(req.params.token, demoPaymob)))
  }))
}
app.post('/api/orders', requireUser, wrap(async (req, res) => { try { const result = await createLegacyOrder(pool, req.user.id, req.get('Idempotency-Key'), req.body?.customer, req.body?.items); const output = await publicOrder(result.order); if (result.created) output.accessToken = result.order.access_token; res.status(result.created ? 201 : 200).json(output) } catch (err) { if (err instanceof LegacyOrderError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.get('/api/orders/:id', wrap(async (req, res) => { const order = (await pool.query('SELECT * FROM orders WHERE id=$1', [req.params.id])).rows[0]; const token = (req.get('Authorization') || '').replace(/^Bearer /, ''); if (!order || Buffer.byteLength(token) !== Buffer.byteLength(order.access_token) || !timingSafeEqual(Buffer.from(token), Buffer.from(order.access_token))) return res.status(404).json({ error: 'Order not found.' }); res.json(await publicOrder(order)) }))
app.get('/api/my/saved', requireUser, wrap(async (req, res) => {
  const rows = (await pool.query('SELECT product_id FROM saved_items WHERE user_id=$1 ORDER BY created_at,product_id', [req.user.id])).rows
  res.set('Cache-Control', 'no-store').json({ productIds: rows.map(row => row.product_id) })
}))
app.put('/api/my/saved/:productId', requireUser, wrap(async (req, res) => {
  const id = req.params.productId
  if (!id || id.length > 200) return res.status(404).json({ error: 'Product not found.' })
  const result = await pool.query(`WITH valid AS (SELECT id FROM products WHERE id=$1 AND active=1 AND ${sellable}),
    saved AS (INSERT INTO saved_items (user_id,product_id) SELECT $2,id FROM valid ON CONFLICT DO NOTHING)
    SELECT EXISTS(SELECT 1 FROM valid) AS present`, [id, req.user.id])
  if (!result.rows[0].present) return res.status(404).json({ error: 'Product not found.' })
  res.status(204).end()
}))
app.delete('/api/my/saved/:productId', requireUser, wrap(async (req, res) => {
  await pool.query('DELETE FROM saved_items WHERE user_id=$1 AND product_id=$2', [req.user.id, req.params.productId])
  res.status(204).end()
}))
app.get('/api/my/orders', requireUser, wrap(async (req, res) => { const orders = (await pool.query('SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id])).rows; res.json(await Promise.all(orders.map(publicOrder))) }))
if (demoFulfillment) app.post('/api/demo/my/orders/:id/deliver', requireUser, wrap(async (req, res) => {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return res.sendStatus(404)
  try { res.json(await publicOrder(await simulateDemoDelivery(pool, req.user.id, req.params.id))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
if (demoFulfillment) app.post('/api/demo/my/orders/:id/return/approve', requireUser, wrap(async (req, res) => {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return res.sendStatus(404)
  try { res.json(await publicOrder(await simulateDemoReturnApproval(pool, req.user.id, req.params.id))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
app.post('/api/my/orders/:id/cancel', requireUser, wrap(async (req, res) => {
  try { res.json(await publicOrder(await cancelOrder(pool, req.user.id, req.params.id))) } catch (err) { if (err instanceof OrderActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
app.post('/api/my/orders/:id/return', requireUser, wrap(async (req, res) => {
  try { const order = await requestReturn(pool, req.user.id, req.params.id, req.body?.reason); res.status(201).json(await publicOrder(order)) } catch (err) { if (err instanceof OrderActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
const requireAdmin = (req, res, next) => req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Administrator access required.' })
const sellerAction = fn => wrap(async (req, res) => { try { await fn(req, res) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } })
const localTestSettings = req => { const settings = testServiceSettings(); const loopback = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress); return { ...settings, courierEnabled:settings.courierEnabled && loopback, payoutsEnabled:settings.payoutsEnabled && loopback } }
const requireTestService = (req, key) => { const settings = localTestSettings(req); if (!settings[key]) throw new AdminActionError(404, 'Test service is unavailable.'); return settings }
app.get('/api/admin/sellers', requireUser, requireAdmin, sellerAction(async (_, res) => { res.set('Cache-Control', 'no-store').json({ sellers: await listSellers(pool) }) }))
app.post('/api/admin/sellers', requireUser, requireAdmin, sellerAction(async (req, res) => { res.status(201).json({ seller: await approveSeller(pool, req.user.id, req.body) }) }))
app.patch('/api/admin/sellers/:id', requireUser, requireAdmin, sellerAction(async (req, res) => { res.json({ seller: await setSellerStatus(pool, req.user.id, req.params.id, req.body) }) }))
app.get('/api/admin/sellers/:id/bosta-location', requireUser, requireAdmin, sellerAction(async (req, res) => { res.set('Cache-Control','no-store').json({location:await getSellerBostaLocation(pool,req.params.id)}) }))
app.put('/api/admin/sellers/:id/bosta-location', requireUser, requireAdmin, sellerAction(async (req, res) => { res.json({location:await setSellerBostaLocation(pool,req.user.id,req.params.id,req.body)}) }))
app.get('/api/admin/seller-bosta-bookings', requireUser, requireAdmin, sellerAction(async (_, res) => {
  const bookings = await sellerBostaTrackingForAdmin(pool, await listSiteSellerBostaBookings(pool))
  res.set('Cache-Control', 'no-store').json({ bookings, trackingEnabled: Boolean(bostaTracking) })
}))
app.patch('/api/admin/seller-bosta-bookings/:id/reconcile', requireUser, requireAdmin, sellerAction(async (req, res) => { res.json({booking:await reconcileSellerBosta(pool,req.user.id,req.params.id,req.body)}) }))
app.post('/api/admin/seller-bosta-bookings/:id/status', requireUser, requireAdmin, sellerAction(async (req, res) => { res.json({booking:await verifySellerBostaStatus(pool,req.user.id,req.params.id,req.body)}) }))
app.post('/api/admin/seller-bosta-bookings/:id/sync', requireUser, requireAdmin, sellerAction(async (req, res) => {
  const { outcome } = await syncBostaTracking(pool, bostaTracking, { selected: { kind: 'seller', id: req.params.id } })
  res.set('Cache-Control', 'no-store').json({ outcome })
}))
app.get('/api/seller/me', requireUser, sellerAction(async (req, res) => { res.set('Cache-Control', 'no-store').json({ seller: await getSeller(pool, req.user.id) }) }))
app.get('/api/seller/products', requireUser, sellerAction(async (req, res) => { res.set('Cache-Control', 'no-store').json({ products: await listSellerProducts(pool, req.user.id) }) }))
app.post('/api/seller/products', requireUser, sellerAction(async (req, res) => { res.status(201).json({ product: await saveSellerProduct(pool, req.user.id, null, req.body) }) }))
app.patch('/api/seller/products/:id', requireUser, sellerAction(async (req, res) => { res.json({ product: await saveSellerProduct(pool, req.user.id, req.params.id, req.body) }) }))
app.get('/api/seller/delivery-rates', requireUser, sellerAction(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await getDeliveryRate(pool, req.user.id, settings().fee))
}))
app.patch('/api/seller/delivery-rates', requireUser, sellerAction(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await saveDeliveryRate(pool, req.user.id, req.body, settings().fee))
}))
app.get('/api/seller/fulfillments', requireUser, sellerAction(async (req, res) => { res.set('Cache-Control', 'no-store').json({ fulfillments: await listSellerFulfillments(pool, req.user.id) }) }))
app.patch('/api/seller/fulfillments/:id', requireUser, sellerAction(async (req, res) => { res.json({ fulfillment: await changeSellerFulfillment(pool, req.user.id, req.params.id, req.body) }) }))
app.get('/api/seller/courier-capabilities', requireUser, sellerAction(async (req, res) => { res.set('Cache-Control','no-store').json(await sellerBostaCapabilities(pool,req.user.id,sellerBostaConfig())) }))
app.get('/api/seller/bosta-bookings', requireUser, sellerAction(async (req, res) => { res.set('Cache-Control','no-store').json({bookings:await listSellerBostaBookings(pool,req.user.id)}) }))
app.post('/api/seller/fulfillments/:id/bosta-booking', requireUser, sellerAction(async (req, res) => { const result=await bookSellerBosta(pool,req.user.id,req.params.id,req.body,sellerBostaConfig()); res.status(result.created ? 201 : 200).json({booking:result.booking}) }))
app.get('/api/seller/test-services', requireUser, sellerAction(async (req, res) => { const seller = await getSeller(pool, req.user.id); if (seller.status !== 'active') throw new AdminActionError(403, 'An active seller account is required.'); res.set('Cache-Control', 'no-store').json(localTestSettings(req)) }))
app.get('/api/seller/test-bookings', requireUser, sellerAction(async (req, res) => { requireTestService(req,'courierEnabled'); res.set('Cache-Control', 'no-store').json({ bookings: await listTestBookings(pool, req.user.id) }) }))
app.post('/api/seller/fulfillments/:id/test-booking', requireUser, sellerAction(async (req, res) => { requireTestService(req,'courierEnabled'); if (req.body && Object.keys(req.body).length) throw new AdminActionError(400, 'No booking fields are required.'); const result=await bookTestCourier(pool, req.user.id, req.params.id); res.status(result.created ? 201 : 200).json({ booking:result.booking }) }))
app.get('/api/seller/test-payouts', requireUser, sellerAction(async (req, res) => { requireTestService(req,'payoutsEnabled'); res.set('Cache-Control', 'no-store').json({ payouts: await listTestPayouts(pool, req.user.id) }) }))
app.get('/api/admin/orders/:id/seller-fulfillments', requireUser, requireAdmin, sellerAction(async (req, res) => { res.set('Cache-Control', 'no-store').json({ fulfillments: await listOrderSellerFulfillments(pool, req.params.id) }) }))
app.get('/api/admin/orders/:id/shipment-allocations', requireUser, requireAdmin, sellerAction(async (req, res) => { res.set('Cache-Control','no-store').json(await getShipmentAllocations(pool,req.params.id)) }))
app.post('/api/admin/orders/:id/shipment-allocation-review', requireUser, requireAdmin, sellerAction(async (req, res) => { res.set('Cache-Control','no-store').json(await reviewShipmentAllocations(pool,req.user.id,req.params.id,req.body)) }))
app.get('/api/admin/orders/:id/platform-fulfillment', requireUser, requireAdmin, sellerAction(async (req, res) => {
  const [platformShipment, tracking] = await Promise.all([
    getPlatformFulfillment(pool, req.params.id), platformBostaTrackingForAdmin(pool, req.params.id),
  ])
  res.set('Cache-Control', 'no-store').json({ platformShipment, tracking, trackingEnabled: Boolean(bostaTracking) })
}))
app.patch('/api/admin/orders/:id/platform-fulfillment', requireUser, requireAdmin, sellerAction(async (req, res) => { res.json({platformShipment:await updatePlatformFulfillment(pool,req.user.id,req.params.id,req.body)}) }))
app.post('/api/admin/orders/:id/platform-fulfillment/sync', requireUser, requireAdmin, sellerAction(async (req, res) => {
  const { outcome } = await syncBostaTracking(pool, bostaTracking, { selected: { kind: 'platform', id: req.params.id } })
  res.set('Cache-Control', 'no-store').json({ outcome })
}))
app.get('/api/admin/test-services', requireUser, requireAdmin, (_, res) => { res.set('Cache-Control','no-store').json(localTestSettings(_)) })
app.get('/api/admin/test-payouts', requireUser, requireAdmin, sellerAction(async (req, res) => { requireTestService(req,'payoutsEnabled'); res.set('Cache-Control','no-store').json({ payouts: await listTestPayouts(pool) }) }))
app.get('/api/admin/test-payout-eligibility/:id', requireUser, requireAdmin, sellerAction(async (req, res) => { const settings=requireTestService(req,'payoutsEnabled'); res.set('Cache-Control','no-store').json(await getTestPayoutEligibility(pool, req.params.id, settings.holdDays)) }))
app.post('/api/admin/test-payouts', requireUser, requireAdmin, sellerAction(async (req, res) => { const settings=requireTestService(req,'payoutsEnabled'); if (!req.body || Object.keys(req.body).some(key => key !== 'fulfillmentId') || typeof req.body.fulfillmentId !== 'string' || !req.body.fulfillmentId || req.body.fulfillmentId.length > 200) throw new AdminActionError(400,'Enter a fulfillment ID.'); const result=await recordTestPayout(pool, req.user.id, req.body.fulfillmentId, settings.holdDays); res.status(result.created ? 201 : 200).json({payout:result.payout}) }))
app.get('/api/admin/settlements', requireUser, requireAdmin, sellerAction(async (_, res) => {
  res.set('Cache-Control', 'no-store').json({ payouts: await listSellerPayouts(pool), settings: payoutSettingsForAdmin() })
}))
app.post('/api/admin/settlements', requireUser, requireAdmin, sellerAction(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ payout: await prepareSellerPayout(pool, req.user.id, req.body, sellerPayoutSettings()) })
}))
app.post('/api/admin/settlements/:id/send', requireUser, requireAdmin, sellerAction(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ payout: await sendSellerPayout(pool, req.user.id, req.params.id, req.body, sellerPayoutSettings()) })
}))
app.post('/api/admin/settlements/:id/reconcile', requireUser, requireAdmin, sellerAction(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ payout: await reconcileSellerPayout(pool, req.user.id, req.params.id, sellerPayoutSettings()) })
}))
app.get('/api/seller/settlements', requireUser, sellerAction(async (req, res) => {
  await getSeller(pool, req.user.id)
  res.set('Cache-Control', 'no-store').json({ payouts: await listSellerPayouts(pool, req.user.id), mode: sellerPayoutSettings().mode })
}))
app.get('/api/admin/providers', requireUser, requireAdmin, (_, res) => { res.set('Cache-Control', 'no-store').json(providerReadiness()) })
app.get('/api/admin/orders', requireUser, requireAdmin, wrap(async (_, res) => {
  const orders = (await pool.query('SELECT * FROM orders ORDER BY created_at DESC')).rows
  res.json(await Promise.all(orders.map(async o => ({ ...await publicOrder(o), customer: JSON.parse(o.customer), bostaBooking: (await pool.query('SELECT state,tracking_number FROM bosta_bookings WHERE order_id=$1', [o.id])).rows[0] || null }))))
}))
app.patch('/api/admin/orders/:id', requireUser, requireAdmin, wrap(async (req, res) => {
  try { res.json(await publicOrder(await changeOrderStatus(pool, req.user.id, req.params.id, req.body?.status))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
app.patch('/api/admin/orders/:id/shipment', requireUser, requireAdmin, wrap(async (req, res) => {
  try { res.json(await publicOrder(await saveShipment(pool, req.user.id, req.params.id, req.body))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
app.patch('/api/admin/returns/:id', requireUser, requireAdmin, wrap(async (req, res) => {
  try { res.json(await publicOrder(await reviewReturn(pool, req.user.id, req.params.id, req.body?.status))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err }
}))
app.post('/api/admin/orders/:id/bosta', requireUser, requireAdmin, wrap(async (req, res) => { try { const key = process.env.NOOR_BOSTA_ENABLED === 'true' ? process.env.NOOR_BOSTA_API_KEY : null; res.json(await publicOrder(await bookBosta(pool, req.user.id, req.params.id, req.body || {}, key))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.post('/api/admin/orders/:id/bosta/reconcile', requireUser, requireAdmin, wrap(async (req, res) => { try { res.json(await publicOrder(await reconcileBosta(pool, req.user.id, req.params.id, req.body || {}))) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.get('/api/admin/products', requireUser, requireAdmin, wrap(async (_, res) => res.json((await pool.query('SELECT * FROM products ORDER BY id')).rows.map(product))))
app.post('/api/admin/products', requireUser, requireAdmin, wrap(async (req, res) => { try { res.status(201).json(await saveProduct(pool, req.user.id, null, req.body)) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.patch('/api/admin/products/:id', requireUser, requireAdmin, wrap(async (req, res) => { try { res.json(await saveProduct(pool, req.user.id, req.params.id, req.body)) } catch (err) { if (err instanceof AdminActionError) return res.status(err.status).json({ error: err.message }); throw err } }))
app.get('/api/admin/customers', requireUser, requireAdmin, wrap(async (_, res) => res.json((await pool.query("SELECT id,name,email,role,created_at FROM users WHERE role='customer' ORDER BY created_at DESC")).rows)))
app.get('/api/admin/audit', requireUser, requireAdmin, wrap(async (_, res) => res.json((await pool.query('SELECT action,target,actor_id,created_at FROM audit_log ORDER BY created_at DESC LIMIT 200')).rows)))
app.get('/api/admin/notifications', requireUser, requireAdmin, wrap(async (_, res) => res.json((await pool.query('SELECT id,recipient,subject,status,attempts,created_at FROM notifications ORDER BY created_at DESC LIMIT 200')).rows)))
if (process.env.NOOR_WEB_ROOT) app.use(express.static(resolve(process.env.NOOR_WEB_ROOT), { index: 'index.html', fallthrough: true }))
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error.' }) })
setInterval(() => { deliverPendingNotifications(pool, mailConfig()).catch(err => console.error('Notification worker error:', err.message)) }, 60000).unref()
startBostaTracking(pool, bostaTracking)
app.listen(Number(process.env.PORT || 4000), process.env.NOOR_HOST || '127.0.0.1', () => console.log('PostgreSQL customer preview listening'))

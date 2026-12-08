import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { classifyTransactionCallback, createPaymentIntention, transactionMessage, verifyTransactionCallback } from '../src/providers/paymob.js'
import { createDemoPaymobIntention, demoCheckoutNonce, signedDemoTransaction, validDemoCheckoutNonce } from '../src/demo-paymob.js'

test('Paymob processed callback canonicalization and tampering', () => {
  const tx = { amount_cents: 100000, created_at: '2024-06-13T11:33:44.592345', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 192036465, integration_id: 4097558, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 217503754 }, owner: 302852, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true }
  assert.equal(transactionMessage(tx), '1000002024-06-13T11:33:44.592345EGPfalsefalse1920364654097558truefalsefalsefalsetruefalse217503754302852false2346MasterCardcardtrue')
  const signature = createHmac('sha512', 'test-secret').update(transactionMessage(tx)).digest('hex')
  assert.equal(verifyTransactionCallback(tx, signature, 'test-secret'), true)
  assert.equal(verifyTransactionCallback({ ...tx, amount_cents: 1 }, signature, 'test-secret'), false)
  assert.equal(verifyTransactionCallback({ ...tx, source_data: null }, signature, 'test-secret'), false)
  assert.equal(verifyTransactionCallback(tx, 'invalid', 'test-secret'), false)
  const attempt = { providerOrderId: 217503754, integrationId: 4097558, amountPiasters: 100000 }
  assert.deepEqual(classifyTransactionCallback(tx, signature, 'test-secret', attempt), { transactionId: 192036465, status: 'paid' })
  assert.throws(() => classifyTransactionCallback(tx, 'invalid', 'test-secret', attempt), /signature/)
  assert.throws(() => classifyTransactionCallback(tx, signature, 'test-secret', { ...attempt, amountPiasters: 1 }), /does not match/)
  const pending = { ...tx, pending: true }
  const pendingSignature = createHmac('sha512', 'test-secret').update(transactionMessage(pending)).digest('hex')
  assert.equal(classifyTransactionCallback(pending, pendingSignature, 'test-secret', attempt).status, 'pending')
  const declined = { ...tx, error_occured: true, success: false }
  const declinedSignature = createHmac('sha512', 'test-secret').update(transactionMessage(declined)).digest('hex')
  assert.equal(classifyTransactionCallback(declined, declinedSignature, 'test-secret', attempt).status, 'failed')
  const refund = { ...tx, is_refunded: true }
  const refundSignature = createHmac('sha512', 'test-secret').update(transactionMessage(refund)).digest('hex')
  assert.throws(() => classifyTransactionCallback(refund, refundSignature, 'test-secret', attempt), /Unsupported/)
})

test('creates an EGP intention with the configured merchant and trusted callbacks', async () => {
  let request
  const args = { secretKey: 'test-secret', integrationId: 123, amountPiasters: 16400, reference: 'order-123', billing: { first_name: 'Test', last_name: 'Customer', email: 'test@example.test', phone_number: '+201000000000' }, notificationUrl: 'https://example.test/paymob/callback', redirectionUrl: 'https://example.test/return' }
  const result = await createPaymentIntention({ ...args, fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ id: 'pi_1', intention_order_id: 42, client_secret: 'secret_1' }) } } })
  assert.equal(request.url, 'https://accept.paymob.com/v1/intention/')
  assert.equal(request.options.headers.Authorization, 'Token test-secret')
  assert.deepEqual(JSON.parse(request.options.body), { amount: 16400, currency: 'EGP', payment_methods: [123], special_reference: 'order-123', billing_data: args.billing, notification_url: args.notificationUrl, redirection_url: args.redirectionUrl, expiration: 900 })
  assert.equal(request.options.redirect, 'error')
  assert.deepEqual(result, { intentionId: 'pi_1', orderId: 42, clientSecret: 'secret_1' })
  await assert.rejects(createPaymentIntention({ ...args, amountPiasters: 1.5 }), /Invalid payment/)
  await assert.rejects(createPaymentIntention({ ...args, redirectionUrl: 'http://example.test/' }), /HTTPS/)
  await assert.rejects(createPaymentIntention({ ...args, fetchImpl: async () => ({ ok: false, status: 403 }) }), /403/)
  await assert.rejects(createPaymentIntention({ ...args, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /reconcile/)
})

test('simulator forms bind a nonce to the session and sign distinct decline and approval transactions', () => {
  const config = { hmacSecret: 'local-fixture-signing-key', integrationId: 1 }
  const session = createDemoPaymobIntention()
  const nonce = demoCheckoutNonce(session.clientSecret, config)
  assert.equal(validDemoCheckoutNonce(session.clientSecret, nonce, config), true)
  assert.equal(validDemoCheckoutNonce('a'.repeat(64), nonce, config), false)
  assert.equal(validDemoCheckoutNonce(session.clientSecret, [nonce], config), false)
  assert.equal(validDemoCheckoutNonce(session.clientSecret, nonce, { ...config, hmacSecret: 'rotated' }), false)
  const descriptor = { providerOrderId: session.orderId, integrationId: 1, amountPiasters: 43700 }
  const row = { provider_order_id: session.orderId, amount_piasters: 43700, created_at: '2026-12-01T00:00:00.000Z' }
  const decline = signedDemoTransaction(row, false, config)
  const approve = signedDemoTransaction(row, true, config)
  assert.notEqual(decline.body.obj.id, approve.body.obj.id)
  assert.equal(classifyTransactionCallback(decline.body.obj, decline.signature, config.hmacSecret, descriptor).status, 'failed')
  assert.equal(classifyTransactionCallback(approve.body.obj, approve.signature, config.hmacSecret, descriptor).status, 'paid')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'
import pg from 'pg'
import { createEgyptOrder, CheckoutConflict } from '../src/postgres-checkout.js'
import { cancelOrder, requestReturn, OrderActionError } from '../src/postgres-orders.js'
import { issueAuthLink, verifyEmail, resetPassword, AuthLinkError } from '../src/postgres-auth-links.js'
import { changeOrderStatus, reviewReturn, saveShipment, saveProduct, AdminActionError } from '../src/postgres-admin.js'
import { deliverPendingNotifications } from '../src/postgres-notifications.js'
import { bookBosta, reconcileBosta } from '../src/postgres-bosta.js'
import { startPaymob, processPaymobCallback } from '../src/postgres-paymob.js'
import { transactionMessage } from '../src/providers/paymob.js'

const url = process.env.NOOR_TEST_POSTGRES_URL

test('PostgreSQL account links and customer orders handle retries and concurrency', { skip: !url }, async t => {
  const schema = 'qa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  for (const version of schemaVersions) await pool.query((await schemaDefinition(version)).sql)
  const added = await saveProduct(pool, 'admin', null, { name: 'New product', nameAr: 'منتج جديد', brand: 'Example', brandAr: 'مثال', description: 'Product details', descriptionAr: 'تفاصيل المنتج', category: 'electronics', price: 10, egpPrice: 100, stock: 2, active: true, image: 'https://example.test/image.png' })
  assert.equal(added.brandAr, 'مثال')
  assert.equal(added.descriptionAr, 'تفاصيل المنتج')
  assert.equal((await saveProduct(pool, 'admin', added.id, { specifications: 'Colour: black', specificationsAr: 'اللون: أسود' })).specificationsAr, 'اللون: أسود')
  await assert.rejects(saveProduct(pool, 'admin', added.id, { specificationsAr: 'س'.repeat(3001) }), AdminActionError)
  assert.equal((await saveProduct(pool, 'admin', added.id, { descriptionAr: 'وصف محدث' })).descriptionAr, 'وصف محدث')
  await assert.rejects(saveProduct(pool, 'admin', added.id, { description: 'x'.repeat(3001) }), AdminActionError)
  assert.equal((await saveProduct(pool, 'admin', added.id, { brandAr: 'علامة محدثة' })).brandAr, 'علامة محدثة')
  await assert.rejects(saveProduct(pool, 'admin', added.id, { brandAr: 'س'.repeat(101) }), AdminActionError)
  assert.equal((await saveProduct(pool, 'admin', added.id, { nameAr: 'منتج محدث', stock: 3 })).nameAr, 'منتج محدث')
  await assert.rejects(saveProduct(pool, 'admin', added.id, { image: 'http://example.test/image.png' }), AdminActionError)
  await pool.query("INSERT INTO users (id,email,name,password_hash,role,created_at,email_verified) VALUES ('u1','u@example.test','Customer','hash','customer','2026-01-01',1)")
  const sent = []
  const transport = options => { assert.equal(options.requireTLS, true); assert.equal(options.connectionTimeout, 15000); assert.equal(options.greetingTimeout, 15000); assert.equal(options.socketTimeout, 30000); return { sendMail: async mail => { sent.push(mail) }, close() {} } }
  const config = { host:'localhost', port:587, secure:false, user:'test', pass:'test', from:'store@example.test', origin:'http://localhost' }
  await pool.query("UPDATE users SET email_verified=0 WHERE id='u1'")
  await issueAuthLink(pool, {id:'u1', email:'u@example.test'}, 'verify', config, transport)
  assert.match(sent[0].text, /تأكيد بريدك الإلكتروني/)
  const verifyUrl = sent[0].text.match(/http[^\s]+/)[0], verifyToken = new URLSearchParams(new URL(verifyUrl).hash.slice(1)).get('token')
  await verifyEmail(pool, verifyToken)
  await assert.rejects(verifyEmail(pool, verifyToken), AuthLinkError)
  assert.equal((await pool.query("SELECT email_verified FROM users WHERE id='u1'")).rows[0].email_verified, 1)
  await pool.query("INSERT INTO sessions VALUES ('test-token', 'u1', $1)", [Date.now() + 100000])
  await issueAuthLink(pool, {id:'u1', email:'u@example.test'}, 'reset', config, transport)
  const resetUrl = sent[1].text.match(/http[^\s]+/)[0], resetToken = new URLSearchParams(new URL(resetUrl).hash.slice(1)).get('token')
  const resetResults = await Promise.allSettled([resetPassword(pool, resetToken, 'new-password-1234'), resetPassword(pool, resetToken, 'new-password-1234')])
  assert.equal(resetResults.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM sessions WHERE user_id='u1'")).rows[0].n, 0)
  const product = { id: 'p1', name: 'Test', nameAr: 'تجربة', egpPrice: 114, egyptVatBps: 1400 }
  await pool.query('INSERT INTO products VALUES ($1,$2,$3,$4)', ['p1', JSON.stringify(product), 1, 1])
  const quote = { currency: 'EGP', lines: [{ productId: 'p1', name: 'Test', nameAr: 'تجربة', unitPrice: 114, quantity: 1, vatBps: 1400, vatPiasters: 1400 }], subtotalPiasters: 11400, deliveryPiasters: 5000, vatPiasters: 2014, totalPiasters: 16400, vatIncluded: true, deliveryMethod: 'standard_manual', paymentMethods: ['cash_on_delivery'] }
  const input = { userId: 'u1', customer: { name: 'Customer', email: 'u@example.test', address: 'Test Cairo', phone: '01012345678' }, items: [{ productId: 'p1', quantity: 1 }], expectedQuote: quote, feeEgp: 50, deliveryVatBps: 1400, paymentMethods: ['cash_on_delivery'] }
  await assert.rejects(createEgyptOrder(pool, { ...input, idempotencyKey: 'stale-quote', expectedQuote: { ...quote, totalPiasters: 16300 } }), CheckoutConflict)
  assert.equal((await pool.query('SELECT stock FROM products WHERE id=$1', ['p1'])).rows[0].stock, 1)
  const outcomes = await Promise.allSettled([createEgyptOrder(pool, { ...input, idempotencyKey: 'order-1' }), createEgyptOrder(pool, { ...input, idempotencyKey: 'order-2' })])
  const successes = outcomes.filter(o => o.status === 'fulfilled')
  assert.equal(successes.length, 1)
  assert.ok(outcomes.find(o => o.status === 'rejected').reason instanceof CheckoutConflict)
  const saved = successes[0].value
  const retry = await createEgyptOrder(pool, { ...input, idempotencyKey: saved.order.idempotency_key })
  assert.equal(retry.created, false)
  assert.equal(retry.order.id, saved.order.id)
  await assert.rejects(createEgyptOrder(pool, { ...input, idempotencyKey: saved.order.idempotency_key, userId: 'another' }), CheckoutConflict)
  await assert.rejects(createEgyptOrder(pool, { ...input, idempotencyKey: saved.order.idempotency_key, customer: { ...input.customer, address: 'A different address' } }), CheckoutConflict)
  await assert.rejects(createEgyptOrder(pool, { ...input, idempotencyKey: saved.order.idempotency_key, expectedQuote: { ...quote, totalPiasters: 16300 } }), CheckoutConflict)
  assert.equal((await pool.query('SELECT stock FROM products WHERE id=$1', ['p1'])).rows[0].stock, 0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM orders')).rows[0].n, 1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action='order.created'")).rows[0].n, 1)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, 1)
  assert.match((await pool.query('SELECT body FROM notifications LIMIT 1')).rows[0].body, /حالة الطلب/)
  await assert.rejects(cancelOrder(pool, 'other', saved.order.id), err => err instanceof OrderActionError && err.status === 404)
  const cancelled = await Promise.all([cancelOrder(pool, 'u1', saved.order.id), cancelOrder(pool, 'u1', saved.order.id)])
  assert.ok(cancelled.every(order => order.status === 'cancelled'))
  assert.equal((await pool.query('SELECT stock FROM products WHERE id=$1', ['p1'])).rows[0].stock, 1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action='order.cancelled'")).rows[0].n, 1)
  const delivered = await createEgyptOrder(pool, { ...input, idempotencyKey: 'order-3' })
  await assert.rejects(requestReturn(pool, 'u1', delivered.order.id, 'Damaged product'), err => err instanceof OrderActionError && err.status === 409)
  await changeOrderStatus(pool, 'admin', delivered.order.id, 'confirmed')
  await assert.rejects(bookBosta(pool, 'admin', delivered.order.id, { city: 'Cairo', districtId: 'district' }, 'test-key', async () => { throw Error('timeout') }), err => err instanceof AdminActionError && err.status === 502)
  await assert.rejects(bookBosta(pool, 'admin', delivered.order.id, { city: 'Cairo', districtId: 'district' }, 'test-key', async () => ({})), AdminActionError)
  await reconcileBosta(pool, 'admin', delivered.order.id, { outcome: 'not_booked', checkedBosta: true })
  const shipped = await bookBosta(pool, 'admin', delivered.order.id, { city: 'Cairo', districtId: 'district' }, 'test-key', async ({payload}) => { assert.equal(payload.cod, 164); return {data:{trackingNumber:'TEST-1'}} })
  assert.equal(JSON.parse(shipped.shipment).trackingNumber, 'TEST-1')
  await changeOrderStatus(pool, 'admin', delivered.order.id, 'shipped')
  await changeOrderStatus(pool, 'admin', delivered.order.id, 'delivered')
  await assert.rejects(saveShipment(pool, 'admin', delivered.order.id, { carrier: 'Test', trackingNumber: '1', trackingUrl: '' }), AdminActionError)
  const returns = await Promise.allSettled([requestReturn(pool, 'u1', delivered.order.id, 'Damaged product'), requestReturn(pool, 'u1', delivered.order.id, 'Damaged product')])
  assert.equal(returns.filter(result => result.status === 'fulfilled').length, 1)
  const requests = (await pool.query('SELECT id FROM return_requests')).rows
  assert.equal(requests.length, 1)
  await reviewReturn(pool, 'admin', requests[0].id, 'approved')
  await assert.rejects(reviewReturn(pool, 'admin', requests[0].id, 'declined'), AdminActionError)
  await pool.query("UPDATE products SET stock=1 WHERE id='p1'")
  const methods = ['cash_on_delivery', 'paymob']
  const online = await createEgyptOrder(pool, { ...input, idempotencyKey: 'online-1', expectedQuote: { ...quote, paymentMethods: methods }, paymentMethods: methods, paymentMethod: 'paymob' })
  const payConfig = { secretKey: 'sk_test_fake', publicKey: 'pk_test_fake', hmacSecret: 'test-hmac', integrationId: 42, origin: 'https://example.test' }
  const fakeIntention = async details => { assert.equal(details.amountPiasters, 16400); return { orderId: 1001, clientSecret: 'test-secret' } }
  const checkoutUrl = await startPaymob(pool, 'u1', online.order.id, payConfig, fakeIntention)
  assert.equal(new URL(checkoutUrl).hostname, 'eg.checkout.paymob.com')
  assert.equal(await startPaymob(pool, 'u1', online.order.id, payConfig, () => { throw Error('must not request twice') }), checkoutUrl)
  await assert.rejects(cancelOrder(pool, 'u1', online.order.id), OrderActionError)
  const tx = { amount_cents: 16400, created_at: '2024-06-13T11:33:44.592345', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 321, integration_id: 42, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 1001 }, owner: 1, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true }
  const signature = createHmac('sha512', payConfig.hmacSecret).update(transactionMessage(tx)).digest('hex')
  await assert.rejects(processPaymobCallback(pool, {type:'TRANSACTION',obj:tx}, 'bad', payConfig), AdminActionError)
  await assert.rejects(processPaymobCallback(pool, {type:'TRANSACTION',obj:{...tx,amount_cents:1}}, signature, payConfig), AdminActionError)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE subject LIKE 'Zanqela payment%'")).rows[0].n, 0)
  await Promise.all([processPaymobCallback(pool, {type:'TRANSACTION',obj:tx}, signature, payConfig), processPaymobCallback(pool, {type:'TRANSACTION',obj:tx}, signature, payConfig)])
  assert.equal((await pool.query('SELECT state FROM paymob_attempts WHERE order_id=$1', [online.order.id])).rows[0].state, 'paid')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM paymob_transactions WHERE order_id=$1', [online.order.id])).rows[0].n, 1)
  const paymentNotices = (await pool.query("SELECT recipient,body FROM notifications WHERE subject LIKE 'Zanqela payment%'")).rows
  assert.equal(paymentNotices.length, 1)
  assert.equal(paymentNotices[0].recipient, 'u@example.test')
  assert.match(paymentNotices[0].body, /تم تأكيد الدفع الإلكتروني/)
  assert.ok(paymentNotices[0].body.includes(online.order.id))
  await pool.query("UPDATE products SET stock=1 WHERE id='p1'")
  const declined = await createEgyptOrder(pool, { ...input, idempotencyKey: 'online-declined', expectedQuote: { ...quote, paymentMethods: methods }, paymentMethods: methods, paymentMethod: 'paymob' })
  await startPaymob(pool, 'u1', declined.order.id, payConfig, async () => ({ orderId: 1002, clientSecret: 'test-secret-2' }))
  const declinedTx = { ...tx, id: 322, order: { id: 1002 }, success: false }
  const declinedSignature = createHmac('sha512', payConfig.hmacSecret).update(transactionMessage(declinedTx)).digest('hex')
  // An unavailable notification queue must roll back payment finalization so the callback can be retried.
  await pool.query("ALTER TABLE notifications ADD CONSTRAINT test_notification_failure CHECK (subject NOT LIKE 'Zanqela payment unsuccessful%')")
  await assert.rejects(processPaymobCallback(pool, { type: 'TRANSACTION', obj: declinedTx }, declinedSignature, payConfig))
  assert.equal((await pool.query('SELECT state FROM paymob_attempts WHERE order_id=$1', [declined.order.id])).rows[0].state, 'ready')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM paymob_transactions WHERE order_id=$1', [declined.order.id])).rows[0].n, 0)
  await pool.query('ALTER TABLE notifications DROP CONSTRAINT test_notification_failure')
  await processPaymobCallback(pool, { type: 'TRANSACTION', obj: declinedTx }, declinedSignature, payConfig)
  await processPaymobCallback(pool, { type: 'TRANSACTION', obj: declinedTx }, declinedSignature, payConfig)
  assert.equal((await pool.query('SELECT state FROM paymob_attempts WHERE order_id=$1', [declined.order.id])).rows[0].state, 'failed')
  const declinedNotices = (await pool.query("SELECT body FROM notifications WHERE subject LIKE 'Zanqela payment unsuccessful%'")).rows
  assert.equal(declinedNotices.length, 1)
  assert.match(declinedNotices[0].body, /تعذر الدفع الإلكتروني/)
  assert.ok(declinedNotices[0].body.includes(declined.order.id))
  await pool.query("UPDATE products SET stock=1 WHERE id='p1'")
  const uncertain = await createEgyptOrder(pool, { ...input, idempotencyKey: 'online-timeout', expectedQuote: { ...quote, paymentMethods: methods }, paymentMethods: methods, paymentMethod: 'paymob' })
  await assert.rejects(startPaymob(pool, 'u1', uncertain.order.id, payConfig, async () => { throw Error('timeout') }), err => err instanceof AdminActionError && err.status === 502)
  await assert.rejects(startPaymob(pool, 'u1', uncertain.order.id, payConfig, fakeIntention), err => err instanceof AdminActionError && err.status === 409)
  await assert.rejects(cancelOrder(pool, 'u1', uncertain.order.id), OrderActionError)
  const pending = (await pool.query("SELECT count(*)::int AS n FROM notifications WHERE status='pending'")).rows[0].n
  const deliveredMail = []
  const mailFactory = () => ({ sendMail: async mail => { deliveredMail.push(mail); await new Promise(resolve => setTimeout(resolve, 10)) }, close() {} })
  const workers = await Promise.all([deliverPendingNotifications(pool, config, mailFactory), deliverPendingNotifications(pool, config, mailFactory)])
  assert.equal(workers.reduce((total, worker) => total + worker.sent, 0), Math.min(pending, 10))
  while (deliveredMail.length < pending) assert.ok((await deliverPendingNotifications(pool, config, mailFactory)).sent > 0)
  assert.equal(deliveredMail.length, pending)
  assert.ok(deliveredMail.some(mail => mail.subject.includes('payment confirmed') && mail.text.includes(online.order.id)))
  assert.ok(deliveredMail.some(mail => mail.subject.includes('payment unsuccessful') && mail.text.includes(declined.order.id)))
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE status='sent'")).rows[0].n, pending)
})

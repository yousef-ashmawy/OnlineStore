import test from 'node:test'
import assert from 'node:assert/strict'
import { checkoutDestination, openPaymobCheckout } from './payment-link.mjs'

test('mobile checkout only opens the Paymob HTTPS destination', () => {
  const good = 'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=test'
  assert.equal(checkoutDestination(good), good)
  for (const value of ['http://eg.checkout.paymob.com/', 'https://eg.checkout.paymob.com.evil.test/', 'https://evil.test@eg.checkout.paymob.com/', 'https://eg.checkout.paymob.com:444/', 'https://eg.checkout.paymob.com/other?publicKey=test', 'https://eg.checkout.paymob.com/?key=test#fragment', 'https://eg.checkout.paymob.com/\\@evil.test', 'javascript:alert(1)', 'not a URL']) assert.throws(() => checkoutDestination(value), /Invalid payment destination/)
})

test('mobile Paymob handoff requests the order and refuses an unsafe redirect', async () => {
  const calls = [], opened = []
  const request = async (path, options) => { calls.push({path, options}); return {checkoutUrl:'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=test'} }
  await openPaymobCheckout('order/1', request, async url => { opened.push(url) })
  assert.equal(calls[0].path, '/api/my/orders/order%2F1/paymob')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(opened.length, 1)
  await assert.rejects(openPaymobCheckout('order', async () => ({checkoutUrl:'https://evil.test/?x=1'}), async () => { throw Error('must not open') }), /Invalid payment destination/)
})


test('mobile hides hosted checkout URLs when the operating system cannot open payment', async () => {
  const secret = 'private-example-client-secret'
  const url = 'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=' + secret
  await assert.rejects(
    openPaymobCheckout('order', async () => ({ checkoutUrl: url }), async () => { throw Error('No handler found for ' + url) }),
    error => { assert.equal(error.message, 'Unable to open online payment. Try again from your orders.'); assert.equal(error.message.includes(secret), false); assert.equal(error.message.includes(url), false); return true }
  )
})

test('simulation mode accepts only the local no-card checkout routes', async () => {
  const url = 'http://127.0.0.1:5199/api/demo/paymob-checkout/' + 'a'.repeat(64)
  const visible = 'http://127.0.0.1:5189/api/demo/paymob-checkout/' + '1'.repeat(64)
  assert.equal(checkoutDestination(url, 'simulation'), url)
  assert.equal(checkoutDestination(visible, 'simulation'), visible)
  for (const bad of [url + '?next=https://evil.test', url + '#x', url.replace('5199','5200'), url.replace('127.0.0.1','localhost'), url.replace('127.0.0.1','127.0.0.2'), url.replace('a'.repeat(64),'A'.repeat(64)), url.replace('a'.repeat(64),'a'.repeat(63)), 'https://eg.checkout.paymob.com/?publicKey=test']) assert.throws(() => checkoutDestination(bad, 'simulation'), /Invalid payment destination/)
  for (const mode of [undefined, 'test', 'live']) assert.throws(() => checkoutDestination(url, mode), /Invalid payment destination/)
  const opened = []
  await openPaymobCheckout('order', async () => ({checkoutUrl:url}), async value => opened.push(value), 'simulation')
  assert.deepEqual(opened, [url])
})

test('mobile checkout uses the API payment mode when the receipt has no mode yet', async () => {
  const checkoutUrl = 'http://127.0.0.1:5189/api/demo/paymob-checkout/' + 'a'.repeat(64)
  const request = async () => ({ checkoutUrl, paymentMode: 'simulation' })
  const opened = []
  const open = async destination => { opened.push(destination) }

  await openPaymobCheckout('order', request, open)
  await assert.rejects(openPaymobCheckout('order', request, open, 'live'), /Invalid payment destination/)
  assert.deepEqual(opened, [checkoutUrl])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { checkoutDestination, openPaymobCheckout } from './payment-link.mjs'

test('checkout accepts only the expected Paymob HTTPS destination', () => {
  const good = 'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=test'
  assert.equal(checkoutDestination(good), good)
  for (const value of ['http://eg.checkout.paymob.com/?x=1', 'https://eg.checkout.paymob.com.evil.test/?x=1', 'https://evil@eg.checkout.paymob.com/?x=1', 'https://eg.checkout.paymob.com:444/?x=1', 'https://eg.checkout.paymob.com/other?x=1', 'https://eg.checkout.paymob.com/?x=1#fragment', 'javascript:alert(1)', null]) assert.throws(() => checkoutDestination(value), /Invalid payment destination/)
})

test('simulation checkout stays on the current allowed loopback storefront', () => {
  const origin = 'http://127.0.0.1:5189'
  const url = origin + '/api/demo/paymob-checkout/' + 'a'.repeat(64)
  assert.equal(checkoutDestination(url, 'simulation', origin), url)
  for (const [destination, mode, shop] of [
    [url, 'live', origin], [url, 'simulation', 'http://127.0.0.1:5199'],
    [url + '?next=https://example.test', 'simulation', origin],
    [url.replace('127.0.0.1', 'localhost'), 'simulation', origin],
  ]) assert.throws(() => checkoutDestination(destination, mode, shop), /Invalid payment destination/)
})

test('checkout handoff never exposes a provider URL or secret in an error', async () => {
  const secret = 'private-test-secret'
  const url = 'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=' + secret
  let path
  await assert.rejects(openPaymobCheckout('order/1', async requested => { path = requested; return { checkoutUrl: url } }, async () => { throw Error('Could not open ' + url) }), error => {
    assert.equal(error.message, 'Unable to open online payment. Try again from your orders.')
    assert.equal(error.message.includes(secret), false)
    return true
  })
  assert.equal(path, '/api/my/orders/order%2F1/paymob')
})

test('payment handoff does not redirect when the customer changes during a delayed response', async () => {
  let current = true
  let resolveResponse
  const deferred = new Promise(resolve => { resolveResponse = resolve })
  const destinations = []
  const pending = openPaymobCheckout('order-1', () => deferred, url => destinations.push(url), () => current)
  current = false
  resolveResponse({ checkoutUrl: 'https://eg.checkout.paymob.com/?publicKey=test&clientSecret=test' })
  await pending
  assert.deepEqual(destinations, [])
})

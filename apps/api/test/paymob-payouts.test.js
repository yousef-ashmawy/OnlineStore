import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { paymobPayoutTransport } from '../src/providers/paymob-payouts.js'

test('Paymob Send uses EGP and correlates verified results to the payout request', async () => {
  const reference = randomUUID(), transactionId = randomUUID()
  const recipient = { name: 'Test Recipient', phone: '01012345678' }
  const match = { issuer: 'bank_wallet', transaction_id: transactionId, client_transaction_reference: reference,
    msisdn: recipient.phone, amount: '84.50', disbursement_status: 'successful' }
  let inquiry = [match], response = match
  const payloads = []
  const provider = paymobPayoutTransport({ clientId: 'client', clientSecret: 'secret', username: 'name', password: 'pass' },
    async (path, options) => {
      payloads.push([path, options])
      if (options.form) return { access_token: 'fixture-token' }
      return options.method === 'GET' ? { results: inquiry } : response
    })
  const payout = { reference, amountPiasters: 8450, recipient }
  assert.deepEqual(await provider.send(payout), { status: 'succeeded', providerReference: transactionId })
  assert.equal(payloads[0][0], '/api/secure/o/token/')
  assert.equal(payloads[0][1].body.get('grant_type'), 'password')
  assert.equal(payloads[1][0], '/api/secure/disburse/')
  assert.equal(payloads[1][1].authorization, 'Bearer fixture-token')
  assert.deepEqual(payloads[1][1].body, {
    issuer: 'bank_wallet', amount: 84.5, msisdn: recipient.phone, full_name: recipient.name,
    client_reference_id: reference, customer_bears_fees: false,
  })
  assert.deepEqual(await provider.inquire(payout), { status: 'succeeded', providerReference: transactionId })
  assert.equal(payloads.at(-1)[0], '/api/secure/transaction/inquire/by-reference/')
  assert.deepEqual(payloads.at(-1)[1].body, { references_list: [reference], bank_transactions: false })
  for (const result of [{ ...match, amount: '84.51' }, { ...match, msisdn: '01012345679' }, { ...match, client_transaction_reference: randomUUID() }]) {
    response = result
    assert.deepEqual(await provider.send(payout), { status: 'review' })
  }
  for (const result of [[], [match, match], [{ ...match, client_transaction_reference: null }]]) {
    inquiry = result
    assert.deepEqual(await provider.inquire(payout), { status: 'review' })
  }
})

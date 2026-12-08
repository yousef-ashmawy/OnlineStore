// Only loaded by the isolated Paymob integration test.
global.fetch = async (url, options) => {
  const body = JSON.parse(options.body)
  if (url !== 'https://accept.paymob.com/v1/intention/' || options.headers.Authorization !== 'Token egy_sk_test_fake' || body.amount !== 16400 || body.currency !== 'EGP' || body.payment_methods[0] !== 42) throw Error('Unexpected Paymob request')
  if (body.billing_data.phone_number === '01099999999') throw Error('Simulated timeout')
  return { ok: true, json: async () => ({ id: 'pi_test_123', intention_order_id: 1001, client_secret: 'test_client_secret' }) }
}

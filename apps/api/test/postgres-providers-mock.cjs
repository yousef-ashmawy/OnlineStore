global.fetch = async (url, options) => {
  const body = JSON.parse(options.body)
  if (url === 'https://accept.paymob.com/v1/intention/' && options.headers.Authorization === 'Token egy_sk_test_fake' && body.amount === 16400 && body.currency === 'EGP') return { ok: true, json: async () => ({ id: 'pi_test', intention_order_id: 1001, client_secret: 'test_client_secret' }) }
  if (url === 'https://app.bosta.co/api/v2/deliveries?apiVersion=1' && options.headers.Authorization === 'test-key' && body.type === 10 && body.cod === 164) return { ok: true, json: async () => ({ success: true, data: { trackingNumber: 'TEST-123' } }) }
  throw Error('Unexpected provider request')
}

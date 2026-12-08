// Loaded only in the isolated API integration test; never contacts Bosta.
global.fetch = async (url, options) => {
  const body = JSON.parse(options.body)
  if (body.dropOffAddress.city === 'ReviewCity') throw Error('Simulated timeout after submission')
  if (url !== 'https://app.bosta.co/api/v2/deliveries?apiVersion=1' || options.headers.Authorization !== 'test-key' || body.type !== 10 || body.cod !== 164 || body.receiver.phone !== '+20 100 123 4567' || body.dropOffAddress.city !== 'Cairo' || body.dropOffAddress.districtId !== 'test-district') throw Error('Unexpected Bosta request')
  return { ok: true, json: async () => ({ success: true, data: { trackingNumber: 'TEST-123' } }) }
}

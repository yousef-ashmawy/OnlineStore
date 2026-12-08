import { request as httpsRequest } from 'node:https'

// Paymob Send has separate credentials and endpoints from incoming Paymob Accept.
const origin = 'https://payouts.paymobsolutions.com'
const referencePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const walletPhone = /^01[0125]\d{8}$/

function requestJson(path, { method = 'POST', authorization, body, form = false }) {
  const content = form ? body.toString() : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = httpsRequest(new URL(path, origin), {
      method,
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/json',
        'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
        'Content-Length': Buffer.byteLength(content),
        ...(authorization ? { Authorization: authorization } : {}),
      },
    }, response => {
      let payload = ''
      let bytes = 0
      response.setEncoding('utf8')
      response.on('data', chunk => {
        bytes += Buffer.byteLength(chunk)
        if (bytes > 128 * 1024) response.destroy(Error('Payout provider response too large.'))
        else payload += chunk
      })
      response.on('error', () => reject(Error('Payout provider connection failed.')))
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(Error('Payout provider rejected the request.'))
        try { resolve(JSON.parse(payload)) } catch { reject(Error('Payout provider response could not be read.')) }
      })
    })
    req.on('error', () => reject(Error('Payout provider connection failed.')))
    req.end(content)
  })
}

function asPiasters(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(value))
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null
}

function classify(result, amountPiasters, recipientPhone, expectedReference) {
  if (!result || typeof result.transaction_id !== 'string' || !referencePattern.test(result.transaction_id) ||
      result.issuer !== 'bank_wallet' || asPiasters(result.amount) !== amountPiasters ||
      (recipientPhone && result.msisdn !== recipientPhone)) return { status: 'review' }
  const clientReference = result.client_transaction_reference || result.client_reference_id || result.reference
  if (clientReference && clientReference !== expectedReference) return { status: 'review' }
  const status = {
    success: 'succeeded', successful: 'succeeded', failed: 'failed', pending: 'pending',
  }[result.disbursement_status]
  return status ? { status, providerReference: result.transaction_id.toLowerCase() } : { status: 'review' }
}

export function paymobPayoutTransport(credentials, request = requestJson) {
  async function authenticate() {
    const auth = await request('/api/secure/o/token/', {
      form: true,
      body: new URLSearchParams({
        grant_type: 'password', client_id: credentials.clientId, client_secret: credentials.clientSecret,
        username: credentials.username, password: credentials.password,
      }),
    })
    if (typeof auth?.access_token !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(auth.access_token)) throw Error('Payout provider token unavailable.')
    return 'Bearer ' + auth.access_token
  }
  return {
    async send({ reference, amountPiasters, recipient }) {
      const reply = await request('/api/secure/disburse/', {
        authorization: await authenticate(),
        body: {
          issuer: 'bank_wallet', amount: amountPiasters / 100, msisdn: recipient.phone,
          full_name: recipient.name, client_reference_id: reference, customer_bears_fees: false,
        },
      })
      return classify(reply, amountPiasters, recipient.phone, reference)
    },
    async inquire({ reference, amountPiasters }) {
      // Paymob documents this operation as GET with a JSON body. Fetch forbids it.
      const reply = await request('/api/secure/transaction/inquire/by-reference/', {
        method: 'GET', authorization: await authenticate(),
        body: { references_list: [reference], bank_transactions: false },
      })
      if (!Array.isArray(reply?.results) || reply.results.length !== 1) return { status: 'review' }
      const [row] = reply.results
      if (!row || (row.client_transaction_reference || row.client_reference_id || row.reference) !== reference) return { status: 'review' }
      return classify(row, amountPiasters, null, reference)
    },
  }
}

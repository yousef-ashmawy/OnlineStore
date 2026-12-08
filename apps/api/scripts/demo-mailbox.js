// Local test inbox. This process never sends mail and must not be exposed publicly.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

function safeActionLink(text) {
  const candidate = String(text).match(/http:\/\/127\.0\.0\.1:5189\/auth\.html#[^\s]+/)?.[0]
  if (!candidate) return null
  try {
    const url = new URL(candidate), params = new URLSearchParams(url.hash.slice(1))
    return url.origin === 'http://127.0.0.1:5189' && url.pathname === '/auth.html' && ['verify', 'reset'].includes(params.get('action')) && /^[a-f0-9]{64}$/.test(params.get('token') || '') ? url.href : null
  } catch { return null }
}

export function renderDemoInbox(messages) {
  const items = messages.slice(-100).reverse().map(mail => {
    const action = safeActionLink(mail.text)
    return `<article><h2>${escape(mail.subject || 'Test message')}</h2><p>To: ${escape(mail.to || '')}</p><pre>${escape(mail.text || '')}</pre>${action ? `<a href="${escape(action)}">Open test account link</a>` : ''}</article>`
  }).join('')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zanqela test inbox</title><style>body{font:16px system-ui;max-width:850px;margin:2rem auto;padding:0 1rem;background:#f7f8fa;color:#20324a}article{background:white;padding:1rem;margin:1rem 0;border:1px solid #dbe2e9;border-radius:8px}h2{font-size:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.5}a{color:#184c8a}</style><h1>Zanqela test inbox</h1><p>Local demo only. These messages were captured on this computer; no email was sent.</p><p><a href="/">Refresh inbox</a> · <a href="http://127.0.0.1:5189/">Return to store</a></p>${items || '<p>No test messages yet.</p>'}</html>`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.NODE_ENV === 'production' || !process.env.ZANQELA_DEMO_MAIL_FILE) throw Error('The local test inbox requires a non-production mail file.')
  const file = resolve(process.env.ZANQELA_DEMO_MAIL_FILE)
  createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/' || !['127.0.0.1:4197', 'localhost:4197'].includes(req.headers.host)) { res.writeHead(404); res.end(); return }
    let messages = []
    try { messages = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)) } catch (err) { if (err.code !== 'ENOENT') { res.writeHead(500); res.end('Could not read the local test inbox.'); return } }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" })
    res.end(renderDemoInbox(messages))
  }).listen(4197, '127.0.0.1', () => console.log('Local test inbox listening on http://127.0.0.1:4197/'))
}

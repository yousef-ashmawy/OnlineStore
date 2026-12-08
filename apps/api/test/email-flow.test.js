import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { pathToFileURL } from 'node:url'

test('verification and password reset use one-time links and revoke old sessions', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-mail-test-'))
  const mailFile = join(directory, 'mail.jsonl')
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const server = spawn(process.execPath, ['--import', pathToFileURL(resolve('test/mail-mock.js')).href, resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, PORT: String(port), NOOR_DATA_FILE: join(directory, 'test.sqlite'), NOOR_ADMIN_EMAIL: '', NOOR_ADMIN_PASSWORD: '', NOOR_SMTP_HOST: 'mock.invalid', NOOR_SMTP_USER: 'test', NOOR_SMTP_PASSWORD: 'test', NOOR_MAIL_FROM: 'store@example.test', NOOR_PUBLIC_URL: 'https://example.test', TEST_MAIL_FILE: mailFile }, stdio: 'ignore' })
  t.after(async () => { if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) } await rm(directory, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${port}`
  let ready = false
  for (let i = 0; i < 100 && !ready; i++) { try { ready = (await fetch(origin + '/api/health')).ok } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 50)) }
  assert.ok(ready, 'test API must start')
  async function request(path, { token, body, method = 'POST' } = {}) {
    const response = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, body: await response.json() }
  }
  const user = await request('/api/auth/register', { body: { name: 'Test Customer', email: 'customer@example.test', password: 'test-password-1234' } })
  assert.equal(user.status, 201)
  assert.equal((await request('/api/auth/verification/request', { token: user.body.token })).status, 200)
  const mail = async index => JSON.parse((await readFile(mailFile, 'utf8')).trim().split('\n')[index])
  const tokenFrom = async index => { const message = await mail(index); assert.equal(message.to, 'customer@example.test'); const url = message.text.match(/https:\/\/example\.test\/auth\.html#[^\s]+/)[0]; return new URLSearchParams(new URL(url).hash.slice(1)).get('token') }
  const verify = await tokenFrom(0)
  assert.equal((await request('/api/auth/verify', { body: { token: verify } })).status, 200)
  assert.equal((await request('/api/auth/verify', { body: { token: verify } })).status, 400)
  assert.equal((await request('/api/auth/me', { token: user.body.token, method: 'GET' })).body.user.emailVerified, true)
  assert.equal((await request('/api/auth/password/request', { body: { email: 'customer@example.test' } })).status, 200)
  const reset = await tokenFrom(1)
  assert.equal((await request('/api/auth/password/reset', { body: { token: reset, password: 'new-test-password-1234' } })).status, 200)
  assert.equal((await request('/api/auth/password/reset', { body: { token: reset, password: 'new-test-password-1234' } })).status, 400)
  assert.equal((await request('/api/auth/me', { token: user.body.token, method: 'GET' })).status, 401)
  assert.equal((await request('/api/auth/login', { body: { email: 'customer@example.test', password: 'new-test-password-1234' } })).status, 200)
})

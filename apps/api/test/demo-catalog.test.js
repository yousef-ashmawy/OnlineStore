import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { categories } from '@noor/catalog'
import { DatabaseSync } from 'node:sqlite'

test('explicit local demo contains sample products in every department', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-demo-test-'))
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const server = spawn(process.execPath, [resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, NODE_ENV: 'development', PORT: String(port), NOOR_DATA_FILE: join(directory, 'demo.sqlite'), NOOR_DEMO_CATALOG: 'true', NOOR_ADMIN_EMAIL: '', NOOR_ADMIN_PASSWORD: '' }, stdio: 'ignore' })
  t.after(async () => { if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) } await rm(directory, { recursive: true, force: true }) })
  let response
  for (let i = 0; i < 100 && !response; i++) { try { response = await fetch(`http://127.0.0.1:${port}/api/egypt/products`) } catch {} if (!response) await new Promise(resolve => setTimeout(resolve, 50)) }
  assert.ok(response?.ok)
  const products = await response.json()
  for (const category of categories.filter(c => c.id !== 'all')) assert.ok(products.some(p => p.category === category.id), `missing ${category.id}`)
  assert.ok(products.every(p => p.demo && p.reviews === 0 && p.stock > 0))
})

test('the demo catalog is rejected in production mode', async () => {
  const child = spawn(process.execPath, [resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, NODE_ENV: 'production', NOOR_DEMO_CATALOG: 'true' }, stdio: 'ignore' })
  const code = await new Promise(resolve => child.once('exit', resolve))
  assert.notEqual(code, 0)
})

test('the demo catalog refuses an existing non-demo inventory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-existing-test-'))
  try {
    const file = join(directory, 'existing.sqlite'), db = new DatabaseSync(file)
    db.exec("CREATE TABLE products (id TEXT PRIMARY KEY, data TEXT NOT NULL, stock INTEGER NOT NULL, active INTEGER NOT NULL); INSERT INTO products VALUES ('existing', '{}', 1, 1)")
    db.close()
    const child = spawn(process.execPath, [resolve('src/server-sqlite-legacy.js')], { env: { ...process.env, NODE_ENV: 'development', NOOR_DATA_FILE: file, NOOR_DEMO_CATALOG: 'true' }, stdio: 'ignore' })
    const code = await new Promise(resolve => child.once('exit', resolve))
    assert.notEqual(code, 0)
    const verify = new DatabaseSync(file)
    try { assert.equal(verify.prepare('SELECT COUNT(*) AS total FROM products').get().total, 1) } finally { verify.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import pg from 'pg'

const url = process.env.NOOR_TEST_POSTGRES_URL
test('SQLite customer data imports once into a versioned PostgreSQL schema', { skip: !url }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zanqela-import-test-'))
  const schema = 'qa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString: url }); await admin.connect(); await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
  let server
  t.after(async () => { if (server && server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)) } await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); if (!resolve(directory).startsWith(resolve(tmpdir()) + sep)) throw Error('Unexpected test directory'); await rm(directory, { recursive:true, force:true }) })
  const socket = createServer(); await new Promise((resolve, reject) => socket.once('error', reject).listen(0,'127.0.0.1',resolve)); const port = socket.address().port; await new Promise(resolve => socket.close(resolve))
  const file = join(directory, 'source.sqlite')
  server = spawn(process.execPath, [resolve('src/server-sqlite-legacy.js')], { env:{...process.env,NODE_ENV:'development',NOOR_DATA_FILE:file,NOOR_DEMO_CATALOG:'true',NOOR_ADMIN_EMAIL:'',NOOR_ADMIN_PASSWORD:'',PORT:String(port)}, stdio:'ignore' })
  let ready = false
  for (let i=0; i<100 && !ready; i++) { try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve,50)) }
  assert.ok(ready)
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Migration Customer',email:'migration@example.test',password:'test-password-1234'})})
  assert.equal(response.status,201)
  server.kill(); await new Promise(resolve => server.once('exit', resolve)); server = null
  async function importer() { const child = spawn(process.execPath, [resolve('scripts/import-sqlite-to-postgres.js')], {env:{...process.env,DATABASE_URL:url,PGOPTIONS:`-c search_path=${schema}`,NOOR_SQLITE_IMPORT_FILE:file},stdio:'ignore'}); return new Promise(resolve => child.once('exit',resolve)) }
  assert.equal(await importer(),0)
  assert.notEqual(await importer(),0)
  assert.equal((await pool.query("SELECT name FROM users WHERE email='migration@example.test'")).rows[0].name,'Migration Customer')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM products')).rows[0].n,18)
  assert.equal((await pool.query("SELECT version FROM schema_migrations WHERE version='001'")).rowCount,1)
  assert.equal((await pool.query("SELECT version FROM schema_migrations WHERE version='002'")).rowCount,1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE version IN ('003','004')")).rows[0].n,2)
  assert.equal((await pool.query("SELECT to_regclass('saved_items') AS name")).rows[0].name,'saved_items')
})

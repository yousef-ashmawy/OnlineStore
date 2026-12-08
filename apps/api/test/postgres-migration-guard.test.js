import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import pg from 'pg'
import { schemaDefinition } from '../src/postgres-schema.js'

const url = process.env.NOOR_TEST_POSTGRES_URL
test('PostgreSQL migration refuses unknown or altered schemas', { skip: !url }, async t => {
  const schema = 'qa_' + randomUUID().replaceAll('-', '')
  const admin = new pg.Client({ connectionString:url }); await admin.connect(); await admin.query(`CREATE SCHEMA "${schema}"`)
  const pool = new pg.Pool({ connectionString:url, options:`-c search_path=${schema}` })
  t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end() })
  async function run(script, extra = {}) { const child = spawn(process.execPath, [resolve(script)], {env:{...process.env,DATABASE_URL:url,PGOPTIONS:`-c search_path=${schema}`,...extra},stdio:'ignore'}); return new Promise((resolve, reject) => { const timer = setTimeout(() => { child.kill(); reject(Error('Unexpected long-running process')) }, 5000); child.once('exit', code => { clearTimeout(timer); resolve(code) }) }) }
  await pool.query('CREATE TABLE orders (id text PRIMARY KEY)')
  await pool.query('CREATE TABLE schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at text NOT NULL)')
  assert.notEqual(await run('scripts/migrate-postgres.js'), 0)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=$1 AND table_name='orders'", [schema])).rows[0].n,1)
  await pool.query('DROP TABLE orders, schema_migrations')
  // Upgrade an existing version 001 database without changing its data.
  const initial = await schemaDefinition('001')
  await pool.query(initial.sql)
  await pool.query('CREATE TABLE schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at text NOT NULL)')
  await pool.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)', ['001', initial.checksum, new Date().toISOString()])
  await pool.query("INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ('existing','existing@example.test','Existing','hash','customer','2026-01-01')")
  assert.equal(await run('scripts/migrate-postgres.js'), 0)
  assert.equal(await run('scripts/migrate-postgres.js'), 0)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM users WHERE id='existing'")).rows[0].n, 1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE version IN ('001','002')")).rows[0].n, 2)
  assert.equal((await pool.query("SELECT to_regclass('saved_items') AS name")).rows[0].name, 'saved_items')
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE version IN ('003','004')")).rows[0].n, 2)
  assert.equal((await pool.query("SELECT to_regclass('seller_accounts') AS name")).rows[0].name, 'seller_accounts')
  assert.equal((await pool.query("SELECT to_regclass('seller_fulfillments') AS name")).rows[0].name, 'seller_fulfillments')
  await pool.query("UPDATE schema_migrations SET checksum='altered' WHERE version='001'")
  assert.notEqual(await run('scripts/migrate-postgres.js'), 0)
  assert.notEqual(await run('src/server.js', {NODE_ENV:'production',NOOR_PUBLIC_URL:'https://example.test',NOOR_CORS_ORIGIN:'https://example.test'}), 0)
})

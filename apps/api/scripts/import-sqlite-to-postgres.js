// One-time copy into an EMPTY PostgreSQL schema. Stop the SQLite API before running.
// Never deletes or overwrites destination rows. Passwords/tokens are copied as stored.
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import pg from 'pg'
import { schemaDefinition, schemaVersions } from '../src/postgres-schema.js'

const source = process.env.NOOR_SQLITE_IMPORT_FILE
const connectionString = process.env.DATABASE_URL
if (!source || !connectionString) throw Error('Set NOOR_SQLITE_IMPORT_FILE and DATABASE_URL; destination must be empty.')
const tables = ['users', 'orders', 'sessions', 'products', 'settings', 'audit_log', 'auth_tokens', 'notifications', 'bosta_bookings', 'return_requests', 'paymob_attempts', 'paymob_transactions']
const sqlite = new DatabaseSync(resolve(source), { readOnly: true })
const client = new pg.Client({ connectionString })
let connected = false
try {
  // A read transaction gives a consistent snapshot; the operator must stop all writes
  // before copying so that the source cannot change after the snapshot.
  sqlite.exec('BEGIN')
  await client.connect(); connected = true
  await client.query('BEGIN')
  await client.query("SELECT pg_advisory_xact_lock(hashtext('zanqela-import'))")
  const { sql: schema, checksum } = await schemaDefinition('001')
  const existingLedger = (await client.query("SELECT to_regclass('schema_migrations') AS name")).rows[0].name
  if (existingLedger && (await client.query('SELECT 1 FROM schema_migrations LIMIT 1')).rowCount) throw Error('Destination already has a migration record; refusing import.')
  await client.query(schema)
  for (const table of tables) {
    const { rows } = await client.query(`SELECT count(*)::int AS count FROM "${table}"`)
    if (rows[0].count !== 0) throw Error(`Destination table ${table} is not empty; refusing import.`)
  }
  for (const table of tables) {
    const sourceColumns = sqlite.prepare(`PRAGMA table_info("${table}")`).all().map(c => c.name)
    if (!sourceColumns.length) throw Error(`Source table ${table} is missing; upgrade the SQLite schema first.`)
    const { rows: targetColumns } = await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1', [table])
    const valid = new Set(targetColumns.map(c => c.column_name))
    if (sourceColumns.some(c => !valid.has(c))) throw Error(`Source table ${table} contains unrecognized columns.`)
    const rows = sqlite.prepare(`SELECT * FROM "${table}"`).iterate()
    const columns = sourceColumns.map(c => `"${c}"`).join(', ')
    const parameters = sourceColumns.map((_, i) => `$${i + 1}`).join(', ')
    let count = 0
    for (const row of rows) { await client.query(`INSERT INTO "${table}" (${columns}) VALUES (${parameters})`, sourceColumns.map(c => row[c])); count++ }
    const result = await client.query(`SELECT count(*)::int AS count FROM "${table}"`)
    if (result.rows[0].count !== count) throw Error(`Count mismatch for ${table}`)
    console.log(`${table}: ${count} rows copied`)
  }
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at text NOT NULL)')
  await client.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)', ['001', checksum, new Date().toISOString()])
  for (const version of schemaVersions.slice(1)) {
    const next = await schemaDefinition(version)
    await client.query(next.sql)
    await client.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)', [version, next.checksum, new Date().toISOString()])
  }
  await client.query('COMMIT')
  sqlite.exec('COMMIT')
  console.log('Copy committed. Validate the destination and restore procedure before cutover.')
} catch (err) {
  if (connected) await client.query('ROLLBACK').catch(() => {})
  try { sqlite.exec('ROLLBACK') } catch {}
  console.error('Import aborted:', err.message)
  process.exitCode = 1
} finally {
  sqlite.close()
  if (connected) await client.end()
}

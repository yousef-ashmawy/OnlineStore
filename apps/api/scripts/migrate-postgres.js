import pg from 'pg'
import { schemaDefinition, schemaVersion, schemaVersions } from '../src/postgres-schema.js'

if (!process.env.DATABASE_URL && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER && process.env.PGPASSWORD)) throw Error('PostgreSQL connection configuration is required.')
const client = new pg.Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {})
await client.connect()
try {
  await client.query('BEGIN')
  await client.query("SELECT pg_advisory_xact_lock(hashtext('zanqela-schema-migration'))")
  const ledger = (await client.query("SELECT to_regclass('schema_migrations') AS name")).rows[0].name
  const existing = (await client.query("SELECT to_regclass('orders') AS name")).rows[0].name
  const records = ledger ? (await client.query('SELECT version,checksum FROM schema_migrations')).rows : []
  if (!records.some(row => row.version === '001') && existing) throw Error('An unversioned store schema already exists. Use a reviewed import or migration; refusing to guess its structure.')
  if (records.some(row => !schemaVersions.includes(row.version))) throw Error('The database has an unknown migration version.')
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at text NOT NULL)')
  let missing = false
  for (const version of schemaVersions) {
    const { sql, checksum } = await schemaDefinition(version)
    const record = records.find(row => row.version === version)
    if (record && (record.checksum !== checksum || missing)) throw Error('The applied migration checksum or order does not match this code.')
    if (!record) { missing = true; await client.query(sql); await client.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)', [version, checksum, new Date().toISOString()]) }
  }
  await client.query('COMMIT')
  console.log(`PostgreSQL schema ${schemaVersion} is ready.`)
} catch (err) { await client.query('ROLLBACK').catch(() => {}); console.error('PostgreSQL migration failed:', err.message); process.exitCode = 1 } finally { await client.end() }

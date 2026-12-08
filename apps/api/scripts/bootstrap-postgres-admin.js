import pg from 'pg'
import { randomBytes, randomUUID, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'

const { DATABASE_URL: connectionString, NOOR_ADMIN_EMAIL, NOOR_ADMIN_PASSWORD } = process.env
const email = typeof NOOR_ADMIN_EMAIL === 'string' ? NOOR_ADMIN_EMAIL.trim().toLowerCase() : ''
const password = NOOR_ADMIN_PASSWORD
if ((!connectionString && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER && process.env.PGPASSWORD)) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 256) throw Error('Set PostgreSQL connection details, a valid NOOR_ADMIN_EMAIL, and NOOR_ADMIN_PASSWORD of 12–256 bytes.')
const salt = randomBytes(16).toString('hex')
const hash = (await promisify(scryptCallback)(password, salt, 64)).toString('hex')
const client = new pg.Client(connectionString ? { connectionString } : {})
await client.connect()
try {
  await client.query('BEGIN')
  await client.query("SELECT pg_advisory_xact_lock(hashtext('zanqela-admin-bootstrap'))")
  if ((await client.query("SELECT 1 FROM users WHERE role='admin' LIMIT 1")).rowCount) throw Error('An administrator already exists; refusing to replace it.')
  if ((await client.query('SELECT 1 FROM users WHERE email=$1', [email])).rowCount) throw Error('That email is already registered; refusing to change its role.')
  await client.query('INSERT INTO users (id,email,name,password_hash,role,created_at,email_verified) VALUES ($1,$2,$3,$4,$5,$6,1)', [randomUUID(), email, 'Administrator', `${salt}:${hash}`, 'admin', new Date().toISOString()])
  await client.query('COMMIT')
  console.log('Administrator created.')
} catch (err) {
  await client.query('ROLLBACK').catch(() => {})
  console.error('Administrator setup failed:', err.message)
  process.exitCode = 1
} finally { await client.end() }

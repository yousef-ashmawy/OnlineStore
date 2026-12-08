import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import pg from 'pg'
import { expandedDemoProducts } from '../src/expanded-demo-products.js'

if (process.env.NODE_ENV !== 'development' || process.env.ZANQELA_SEED_DEMO_CATALOG !== 'true') {
  throw Error('Run this explicitly against a development demo database.')
}
const database = new URL(process.env.DATABASE_URL || '')
if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hostname !== '127.0.0.1') {
  throw Error('The sample catalog requires an IPv4 loopback PostgreSQL URL.')
}

const imageDirectory = new URL('../data/visible-demo/images/', import.meta.url)
const imageOrigin = 'http://127.0.0.1:4198'
const db = new pg.Client({ connectionString: database.toString() })
await db.connect()
try {
  await db.query('BEGIN')
  await db.query("SELECT pg_advisory_xact_lock(hashtext('zanqela-demo-catalog'))")
  const marker = await db.query("SELECT 1 FROM settings WHERE key='demo_catalog_seeded'")
  if (!marker.rowCount) throw Error('Refusing to seed a database without the demo catalog marker.')

  await mkdir(imageDirectory, { recursive: true })
  let inserted = 0
  for (const { stock, ...product } of expandedDemoProducts) {
    const bytes = await readFile(new URL(`../demo-assets/${product.id}.jpg`, import.meta.url))
    const filename = `${createHash('sha256').update(bytes).digest('hex')}.jpg`
    try { await writeFile(new URL(filename, imageDirectory), bytes, { flag: 'wx' }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    const data = { ...product, image: `${imageOrigin}/${filename}` }
    const result = await db.query('INSERT INTO products (id,data,stock,active) VALUES ($1,$2,$3,1) ON CONFLICT (id) DO NOTHING', [product.id, JSON.stringify(data), stock])
    inserted += result.rowCount
  }
  await db.query('COMMIT')
  console.log(`Sample catalog ready. Added ${inserted} new listings.`)
} catch (error) {
  await db.query('ROLLBACK')
  throw error
} finally {
  await db.end()
}

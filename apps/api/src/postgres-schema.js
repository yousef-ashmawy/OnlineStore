import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export const schemaVersions = ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012']
export const schemaVersion = schemaVersions.at(-1)
const files = { '001': '001-postgres.sql', '002': '002-saved-items.sql', '003': '003-marketplace.sql', '004': '004-seller-fulfillment.sql', '005': '005-seller-test-services.sql', '006': '006-seller-delivery-rates.sql', '007': '007-seller-bosta.sql', '008': '008-seller-payouts.sql', '009': '009-shipment-allocations.sql', '010': '010-seller-bosta-tracking.sql', '011': '011-paymob-modes.sql', '012': '012-platform-bosta-tracking.sql' }
export async function schemaDefinition(version = schemaVersion) {
  if (!files[version]) throw Error(`Unknown migration version ${version}`)
  const sql = await readFile(new URL('../migrations/' + files[version], import.meta.url), 'utf8')
  return { sql, checksum: createHash('sha256').update(sql).digest('hex') }
}
export async function verifySchema(client) {
  const records = (await client.query('SELECT version,checksum FROM schema_migrations')).rows
  if (records.some(record => !schemaVersions.includes(record.version))) throw Error('PostgreSQL schema has an unknown migration version.')
  for (const version of schemaVersions) {
    const { checksum } = await schemaDefinition(version)
    if (!records.some(record => record.version === version && record.checksum === checksum)) throw Error('PostgreSQL schema is not at the expected version; run the reviewed migration first.')
  }
  const required = ['users','orders','sessions','products','settings','audit_log','auth_tokens','auth_attempts','notifications','bosta_bookings','return_requests','paymob_attempts','paymob_transactions','saved_items','seller_accounts','seller_products','seller_fulfillments','test_courier_bookings','test_seller_payouts','seller_bosta_locations','seller_bosta_bookings','seller_payouts','shipment_allocations','shipment_allocation_reviews','platform_fulfillments','seller_bosta_tracking','platform_bosta_tracking']
  const result = await client.query('SELECT name FROM unnest($1::text[]) AS required(name) WHERE to_regclass(name) IS NULL', [required])
  if (result.rows.length) throw Error('PostgreSQL schema is missing required tables; restore or repair the database before starting.')
}

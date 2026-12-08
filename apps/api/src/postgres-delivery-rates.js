import { randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'

export async function getDeliveryRate(pool, userId, defaultFeeEgp) {
  const { rows: [seller] } = await pool.query(
    "SELECT delivery_fee_egp FROM seller_accounts WHERE user_id=$1 AND status='active'", [userId]
  )
  if (!seller) throw new AdminActionError(403, 'An active seller account is required.')
  return { feeEgp: seller.delivery_fee_egp, defaultFeeEgp }
}

export async function saveDeliveryRate(pool, userId, input, defaultFeeEgp) {
  if (!input || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'feeEgp')) {
    throw new AdminActionError(400, 'Enter a delivery rate or use the platform default.')
  }
  const { feeEgp } = input
  if (feeEgp !== null && (!Number.isSafeInteger(feeEgp) || feeEgp < 0 || feeEgp > 1000000)) {
    throw new AdminActionError(400, 'Enter a delivery rate in whole EGP between 0 and 1,000,000.')
  }
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const now = new Date().toISOString()
    const { rows: [seller] } = await db.query(
      "SELECT id,delivery_fee_egp FROM seller_accounts WHERE user_id=$1 AND status='active' FOR UPDATE", [userId]
    )
    if (!seller) throw new AdminActionError(403, 'An active seller account is required.')
    if (seller.delivery_fee_egp !== feeEgp) {
      await db.query('UPDATE seller_accounts SET delivery_fee_egp=$1,updated_at=$2 WHERE id=$3', [feeEgp, now, seller.id])
      await db.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(), userId, 'seller.delivery_rate_updated', seller.id, now])
    }
    await db.query('COMMIT')
    return { feeEgp, defaultFeeEgp }
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    db.release()
  }
}

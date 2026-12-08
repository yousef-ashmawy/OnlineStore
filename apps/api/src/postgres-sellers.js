import { randomUUID } from 'node:crypto'
import { AdminActionError, saveProductInTransaction } from './postgres-admin.js'

const productFields = new Set(['name','nameAr','brand','brandAr','description','descriptionAr','specifications','specificationsAr','category','egpPrice','stock','active','image'])
const sellerView = row => ({ id: row.id, userId: row.user_id, name: row.name, email: row.email, status: row.status, createdAt: row.created_at })
async function transaction(pool, fn) { const client = await pool.connect(); try { await client.query('BEGIN'); const value = await fn(client); await client.query('COMMIT'); return value } catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err } finally { client.release() } }
async function audit(client, actor, action, id) { await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)', [randomUUID(), actor, action, id, new Date().toISOString()]) }

export async function listSellers(pool) {
  return (await pool.query('SELECT s.*,u.email FROM seller_accounts s JOIN users u ON u.id=s.user_id ORDER BY s.created_at DESC,s.id')).rows.map(sellerView)
}
export async function approveSeller(pool, actor, input) {
  if (!input || Object.keys(input).some(k => !['email','name'].includes(k)) || typeof input.email !== 'string' || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120 || input.email.length > 254) throw new AdminActionError(400, 'Enter a registered email and seller name.')
  return transaction(pool, async client => {
    const user = (await client.query('SELECT id,email,role FROM users WHERE email=$1 FOR UPDATE', [input.email.trim().toLowerCase()])).rows[0]
    if (!user || user.role !== 'customer') throw new AdminActionError(404, 'Registered customer not found.')
    const id = randomUUID(), now = new Date().toISOString()
    let seller
    try { seller = (await client.query("INSERT INTO seller_accounts (id,user_id,name,status,created_at,updated_at) VALUES ($1,$2,$3,'active',$4,$4) RETURNING *", [id,user.id,input.name.trim(),now])).rows[0] } catch (err) { if (err.code === '23505') throw new AdminActionError(409, 'This customer already has a seller account.'); throw err }
    await audit(client,actor,'seller.approved',id)
    return sellerView({ ...seller, email: user.email })
  })
}
export async function setSellerStatus(pool, actor, id, input) {
  if (!input || Object.keys(input).some(k => k !== 'status') || !['active','suspended'].includes(input.status)) throw new AdminActionError(400, 'Invalid seller status.')
  return transaction(pool, async client => {
    const row = (await client.query('SELECT s.*,u.email FROM seller_accounts s JOIN users u ON u.id=s.user_id WHERE s.id=$1 FOR UPDATE OF s', [id])).rows[0]
    if (!row) throw new AdminActionError(404, 'Seller not found.')
    if (row.status !== input.status) { await client.query('UPDATE seller_accounts SET status=$1,updated_at=$2 WHERE id=$3', [input.status,new Date().toISOString(),id]); await audit(client,actor,'seller.' + input.status,id) }
    return sellerView({ ...row, status: input.status })
  })
}
export async function getSeller(pool, userId) {
  const seller = (await pool.query('SELECT id,name,status FROM seller_accounts WHERE user_id=$1', [userId])).rows[0]
  if (!seller) throw new AdminActionError(404, 'Seller account not found.')
  return seller
}
async function activeSeller(client, userId) {
  const seller = (await client.query('SELECT id,name,status FROM seller_accounts WHERE user_id=$1 FOR SHARE', [userId])).rows[0]
  if (!seller || seller.status !== 'active') throw new AdminActionError(403, 'An active seller account is required.')
  return seller
}
export async function listSellerProducts(pool, userId) {
  return transaction(pool, async client => {
    const seller = await activeSeller(client,userId)
    const rows = (await client.query('SELECT p.* FROM products p JOIN seller_products sp ON sp.product_id=p.id WHERE sp.seller_id=$1 ORDER BY p.id', [seller.id])).rows
    return rows.map(row => ({ ...JSON.parse(row.data), stock: row.stock, active: !!row.active }))
  })
}
export async function saveSellerProduct(pool, userId, id, input) {
  if (!input || Array.isArray(input) || typeof input !== 'object' || Object.keys(input).some(key => !productFields.has(key))) throw new AdminActionError(400, 'Invalid seller product fields.')
  if (!id && !Object.hasOwn(input, 'egpPrice')) throw new AdminActionError(400, 'An EGP price is required.')
  if (Object.hasOwn(input, 'egpPrice') && (!Number.isSafeInteger(input.egpPrice) || input.egpPrice < 1 || input.egpPrice > 1000000)) throw new AdminActionError(400, 'Invalid EGP price.')
  const fields = { ...input, ...(Object.hasOwn(input, 'egpPrice') ? { price: input.egpPrice } : {}) }
  return transaction(pool, async client => {
    const seller = await activeSeller(client,userId)
    return saveProductInTransaction(client, userId, id, fields, seller.id)
  })
}

// Checkout locks the owner before locking products, matching seller edits and
// suspension. A suspension cannot race a new stock reservation.
export async function lockProductSellers(client, productIds) {
  const rows = (await client.query('SELECT id,status FROM seller_accounts WHERE id IN (SELECT seller_id FROM seller_products WHERE product_id=ANY($1::text[])) ORDER BY id FOR SHARE', [productIds])).rows
  return rows.every(row => row.status === 'active')
}

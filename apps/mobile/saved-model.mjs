const ids = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 256))] : []
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256

// Guest saves and not-yet-merged saves remain separate from account data.
export function readSavedModel(raw, legacy) {
  if (raw == null) return { guest: ids(JSON.parse(legacy || '[]')), pending: {}, operations: {} }
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.guest) || !parsed.pending || typeof parsed.pending !== 'object' || Array.isArray(parsed.pending)) throw Error('Invalid saved items data')
  const operations = parsed.operations ?? {}
  if (typeof operations !== 'object' || Array.isArray(operations)) throw Error('Invalid saved items data')
  return { guest: ids(parsed.guest), pending: Object.fromEntries(Object.entries(parsed.pending).map(([user, items]) => [user, ids(items)])), operations: Object.fromEntries(Object.entries(operations).map(([user, values]) => [user, Object.fromEntries(Object.entries(values && typeof values === 'object' && !Array.isArray(values) ? values : {}).filter(([id, wanted]) => validId(id) && typeof wanted === 'boolean'))])) }
}

export function claimGuestSaves(model, userId) {
  const pending = { ...model.pending }
  pending[userId] = ids([...(pending[userId] || []), ...model.guest])
  return { ...model, guest: [], pending }
}

export function clearPendingSaves(model, userId) {
  const pending = { ...model.pending }
  delete pending[userId]
  return { ...model, pending }
}

export function toggleGuestSave(model, productId) {
  return { ...model, guest: model.guest.includes(productId) ? model.guest.filter(id => id !== productId) : [...model.guest, productId] }
}

// Keep a failed account change with its owner until it is acknowledged by the API.
export function queueAccountSave(model, userId, productId, wanted) {
  if (!validId(userId) || !validId(productId) || typeof wanted !== 'boolean') throw Error('Invalid saved item change')
  const pending = { ...model.pending }
  if (pending[userId]) pending[userId] = pending[userId].filter(id => id !== productId)
  const operations = { ...(model.operations || {}), [userId]: { ...(model.operations?.[userId] || {}), [productId]: wanted } }
  return { ...model, pending, operations }
}

export function clearAccountSaveOperations(model, userId) {
  const operations = { ...(model.operations || {}) }
  delete operations[userId]
  return { ...model, operations }
}

// Persist the account claim before any network calls. A failed or interrupted
// merge can then be retried only by the same account, without losing guest saves.
export async function syncAccountSaves({ userId, token, current, getModel, persist, request }) {
  if (typeof userId !== 'string' || !userId || typeof token !== 'string' || !token) throw Error('Missing account identity')
  const claimed = claimGuestSaves(getModel(), userId)
  await persist(claimed)
  if (!current()) return null
  const initial = await request('/api/my/saved', {}, token)
  if (!Array.isArray(initial?.productIds)) throw Error('Invalid saved items response')
  const known = new Set(initial.productIds)
  let unavailable = false
  for (const id of claimed.pending[userId] || []) {
    if (!current()) return null
    if (!known.has(id)) {
      try { await request('/api/my/saved/' + encodeURIComponent(id), { method: 'PUT' }, token) }
      catch (err) { if (err.status !== 404) throw err; unavailable = true }
    }
  }
  for (const [id, wanted] of Object.entries(claimed.operations?.[userId] || {})) {
    if (!current()) return null
    try { await request('/api/my/saved/' + encodeURIComponent(id), { method: wanted ? 'PUT' : 'DELETE' }, token) }
    catch (err) { if (!wanted || err.status !== 404) throw err; unavailable = true }
  }
  if (!current()) return null
  const latest = await request('/api/my/saved', {}, token)
  if (!Array.isArray(latest?.productIds)) throw Error('Invalid saved items response')
  if (!current()) return null
  await persist(clearAccountSaveOperations(clearPendingSaves(getModel(), userId), userId))
  if (!current()) return null
  return { ids: ids(latest.productIds), unavailable }
}

const guestKey = 'noor-saved'
const claimKey = 'zanqela-saved-guest-claim'
const pendingKey = userId => `zanqela-saved-pending:${encodeURIComponent(userId)}`
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256

function readGuestRaw(storage) {
  try { const value = JSON.parse(storage.getItem(guestKey) || '[]'); return Array.isArray(value) ? [...new Set(value.filter(validId))] : [] } catch { return [] }
}
export function readGuestSaved(storage) {
  try { return storage.getItem(claimKey) ? [] : readGuestRaw(storage) } catch { return [] }
}

// Per-account pending operations survive an offline retry and are never merged
// into a different account. Requests are serialized so rapid toggles settle in order.
export function createSavedSync({ storage, request, onChange }) {
  let generation = 0, session = null, pending = Object.create(null), server = [], items = readGuestSaved(storage)
  let ready = true, error = '', running = false, needsFetch = false, fetchVersion = 0
  const emit = () => onChange({ owner: session?.userId ?? null, items: [...items], ready, error })
  const overlay = () => { const result = new Set(server); for (const [id, wanted] of Object.entries(pending)) wanted ? result.add(id) : result.delete(id); items = [...result] }
  const readPending = userId => { try { const value = JSON.parse(storage.getItem(pendingKey(userId)) || '{}'); return Object.assign(Object.create(null), value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([id, wanted]) => validId(id) && typeof wanted === 'boolean')) : {}) } catch { return Object.create(null) } }
  const persist = () => storage.setItem(pendingKey(session.userId), JSON.stringify(pending))

  async function drain(g) {
    if (!session || running || g !== generation) return
    running = true
    const active = () => g === generation
    try {
      while (active()) {
        if (needsFetch) {
          const requestedVersion = fetchVersion
          const result = await request('/api/my/saved', {}, session.token)
          if (!active()) return
          if (!Array.isArray(result?.productIds) || !result.productIds.every(validId)) throw Error('Invalid saved items response')
          server = [...new Set(result.productIds)]; needsFetch = fetchVersion !== requestedVersion; ready = true; error = ''; overlay(); emit()
          if (needsFetch) continue
        }
        const entry = Object.entries(pending)[0]
        if (!entry) break
        const [id, wanted] = entry
        try { await request('/api/my/saved/' + encodeURIComponent(id), { method: wanted ? 'PUT' : 'DELETE' }, session.token) }
        catch (err) {
          if (!active()) return
          if (wanted && (err.status === 404 || err.status === 400)) {
            if (pending[id] === wanted) { delete pending[id]; persist() }
            server = server.filter(value => value !== id); overlay(); error = 'Some saved products are no longer available.'; emit(); continue
          }
          throw err
        }
        if (!active()) return
        server = wanted ? [...new Set([...server, id])] : server.filter(value => value !== id)
        if (pending[id] === wanted) { delete pending[id]; persist() }
        overlay(); emit()
      }
    } catch {
      if (active()) { error = 'Could not sync saved items. Try again.'; emit() }
    } finally { if (active()) running = false }
  }

  function setSession(next) {
    generation++; session = next; running = false; error = ''
    if (!next) { pending = Object.create(null); server = []; items = readGuestSaved(storage); try { ready = !storage.getItem(claimKey) } catch { ready = false }; if (!ready) error = 'Sign in to the original account to finish syncing saved items.'; needsFetch = false; emit(); return }
    ready = false; server = []; items = []; pending = readPending(next.userId); needsFetch = true; fetchVersion++
    try {
      const claim = storage.getItem(claimKey)
      const guests = !claim || claim === next.userId ? readGuestRaw(storage) : []
      for (const id of guests) if (!Object.hasOwn(pending, id)) pending[id] = true
      // The claim keeps an interrupted transfer scoped to its original account.
      if (guests.length) { storage.setItem(claimKey, next.userId); persist(); storage.setItem(guestKey, '[]'); storage.removeItem(claimKey) }
      else if (claim === next.userId) storage.removeItem(claimKey)
      emit(); void drain(generation)
    } catch { error = 'Could not sync saved items. Try again.'; emit() }
  }

  function toggle(id) {
    if (!validId(id) || !ready) return
    const wanted = !items.includes(id)
    if (!session) {
      const next = wanted ? [...items, id] : items.filter(value => value !== id)
      try { storage.setItem(guestKey, JSON.stringify(next)); items = next; error = '' } catch { error = 'Could not save items on this device.' }
      emit(); return
    }
    const old = pending[id]; pending[id] = wanted
    try { persist() } catch { if (old === undefined) delete pending[id]; else pending[id] = old; error = 'Could not save items on this device.'; emit(); return }
    error = ''; overlay(); emit(); void drain(generation)
  }

  function refresh() { if (session) { if (!ready && error) { setSession(session); return } needsFetch = true; fetchVersion++; error = ''; emit(); void drain(generation) } }
  function dispose() { generation++; session = null }
  return { setSession, toggle, refresh, dispose }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { readSavedModel, claimGuestSaves, clearPendingSaves, toggleGuestSave, queueAccountSave, syncAccountSaves } from './saved-model.mjs'

test('guest saves migrate and are claimed by one account without leaking to another', () => {
  let model = readSavedModel(null, '["p1","p1","p2",null]')
  model = claimGuestSaves(model, 'alice')
  assert.deepEqual(model.guest, [])
  assert.deepEqual(model.pending.alice, ['p1', 'p2'])
  model = toggleGuestSave(model, 'p3')
  model = claimGuestSaves(model, 'bob')
  assert.deepEqual(model.pending.alice, ['p1', 'p2'])
  assert.deepEqual(model.pending.bob, ['p3'])
  assert.deepEqual(clearPendingSaves(model, 'alice').pending, { bob: ['p3'] })
})

test('preserves pending imports after restart and rejects corrupt local state', () => {
  const model = claimGuestSaves({ guest: ['p1'], pending: {}, operations: {} }, 'alice')
  assert.deepEqual(readSavedModel(JSON.stringify(model), '[]'), model)
  assert.throws(() => readSavedModel('{broken', '[]'))
  assert.throws(() => readSavedModel('{"guest":[]}', '[]'))
})

test('offline merge keeps its claim for retry and does not move it to another account', async () => {
  let model = { guest: ['p1'], pending: {} }
  const base = { token: 'token-a', userId: 'alice', current: () => true, getModel: () => model, persist: async value => { model = value } }
  await assert.rejects(syncAccountSaves({ ...base, request: async () => { throw Error('offline') } }))
  assert.deepEqual(model, { guest: [], pending: { alice: ['p1'] } })
  const remote = new Set(['existing'])
  const request = async (path, options) => {
    if (options.method === 'PUT') { remote.add(decodeURIComponent(path.split('/').pop())); return null }
    return { productIds: [...remote] }
  }
  const other = await syncAccountSaves({ ...base, token: 'token-b', userId: 'bob', request })
  assert.deepEqual(other.ids, ['existing'])
  assert.deepEqual(model.pending.alice, ['p1'])
  const merged = await syncAccountSaves({ ...base, request })
  assert.deepEqual(merged.ids, ['existing', 'p1'])
  assert.deepEqual(model.pending, {})
})

test('an interrupted session keeps its pending saves without applying later work', async () => {
  let model = { guest: ['p1'], pending: {} }, active = true, calls = 0
  const result = await syncAccountSaves({ userId: 'alice', token: 'old', current: () => active, getModel: () => model, persist: async value => { model = value }, request: async () => { calls++; active = false; return { productIds: [] } } })
  assert.equal(result, null)
  assert.equal(calls, 1)
  assert.deepEqual(model.pending.alice, ['p1'])
})

test('unavailable guest items do not prevent other saves from syncing', async () => {
  let model = { guest: ['missing', 'p2'], pending: {} }
  const remote = new Set()
  const result = await syncAccountSaves({ userId: 'alice', token: 'a', current: () => true, getModel: () => model, persist: async value => { model = value }, request: async (path, options) => { if (options.method === 'PUT') { const id = path.split('/').pop(); if (id === 'missing') throw Object.assign(Error('not found'), { status: 404 }); remote.add(id); return null } return { productIds: [...remote] } } })
  assert.deepEqual(result, { ids: ['p2'], unavailable: true })
  assert.deepEqual(model.pending, {})
})

test('failed account removals survive restart, stay with their account, and retry', async () => {
  let model = queueAccountSave({ guest: [], pending: { alice: ['p1'] }, operations: {} }, 'alice', 'p1', false)
  assert.deepEqual(model.pending.alice, [])
  model = readSavedModel(JSON.stringify(model), '[]')
  const remote = { alice: new Set(['p1']), bob: new Set(['p1']) }
  let offline = true
  const request = async (path, options, token) => {
    if (path === '/api/my/saved') return { productIds: [...remote[token]] }
    if (offline) throw Error('offline')
    const id = decodeURIComponent(path.split('/').at(-1))
    options.method === 'PUT' ? remote[token].add(id) : remote[token].delete(id)
  }
  const base = { current: () => true, getModel: () => model, persist: async value => { model = value }, request }
  await assert.rejects(syncAccountSaves({ ...base, userId: 'alice', token: 'alice' }))
  assert.deepEqual(model.operations.alice, { p1: false })
  offline = false
  await syncAccountSaves({ ...base, userId: 'bob', token: 'bob' })
  assert.deepEqual([...remote.bob], ['p1'])
  assert.deepEqual(model.operations.alice, { p1: false })
  const result = await syncAccountSaves({ ...base, userId: 'alice', token: 'alice' })
  assert.deepEqual(result.ids, [])
  assert.deepEqual(model.operations, {})
})

test('unavailable account saves are dropped without blocking other changes', async () => {
  let model = queueAccountSave({ guest: [], pending: {}, operations: {} }, 'alice', 'missing', true)
  model = queueAccountSave(model, 'alice', 'p2', true)
  const remote = new Set()
  const result = await syncAccountSaves({ userId: 'alice', token: 'a', current: () => true, getModel: () => model, persist: async value => { model = value }, request: async (path, options) => { if (options.method === 'PUT') { const id = path.split('/').pop(); if (id === 'missing') throw Object.assign(Error('not found'), { status: 404 }); remote.add(id); return null } return { productIds: [...remote] } } })
  assert.deepEqual(result, { ids: ['p2'], unavailable: true })
  assert.deepEqual(model.operations, {})
})

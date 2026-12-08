import test from 'node:test'
import assert from 'node:assert/strict'
import { createSavedSync } from './saved-sync.mjs'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }
}
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function until(predicate) { for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 2)); assert.ok(predicate(), 'expected state was not reached') }

test('guest items are claimed by one account and stale responses cannot leak between accounts', async () => {
  const storage = memoryStorage({ 'noor-saved': JSON.stringify(['guest']) }), slow = defer(), accounts = { a: new Set(), b: new Set() }
  let view, first = true
  const request = async (path, options, token) => {
    if (path === '/api/my/saved') { if (token === 'a' && first) { first = false; await slow.promise } return { productIds: [...accounts[token]] } }
    const id = decodeURIComponent(path.split('/').at(-1)); options.method === 'PUT' ? accounts[token].add(id) : accounts[token].delete(id)
    return null
  }
  const sync = createSavedSync({ storage, request, onChange: next => { view = next } })
  sync.setSession({ userId: 'user-a', token: 'a' })
  assert.equal(storage.getItem('noor-saved'), '[]')
  sync.setSession({ userId: 'user-b', token: 'b' })
  await until(() => view.owner === 'user-b' && view.ready)
  slow.resolve(); await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(view.items, [])
  assert.deepEqual([...accounts.b], [])
  sync.setSession({ userId: 'user-a', token: 'a' })
  await until(() => accounts.a.has('guest'))
  assert.deepEqual(view.items, ['guest'])
})

test('rapid toggles are serialized and failed changes can be retried', async () => {
  const storage = memoryStorage(), waiting = defer(), remote = new Set(['item']), calls = []
  let view, pause = true, fail = false
  const request = async (path, options) => {
    if (path === '/api/my/saved') return { productIds: [...remote] }
    calls.push(options.method)
    if (pause) { pause = false; await waiting.promise }
    if (fail) throw Error('offline')
    options.method === 'PUT' ? remote.add('item') : remote.delete('item')
    return null
  }
  const sync = createSavedSync({ storage, request, onChange: next => { view = next } })
  sync.setSession({ userId: 'u', token: 'token' }); await until(() => view.ready)
  sync.toggle('item'); sync.toggle('item'); waiting.resolve()
  await until(() => calls.length === 2 && remote.has('item'))
  assert.deepEqual(calls, ['DELETE', 'PUT'])
  fail = true; sync.toggle('item'); await until(() => !!view.error)
  assert.deepEqual(view.items, [])
  fail = false; sync.refresh(); await until(() => !remote.has('item') && !view.error)
})

test('an interrupted guest transfer stays with its original account', async () => {
  const storage = memoryStorage({ 'noor-saved': JSON.stringify(['guest']) }), originalSet = storage.setItem
  let fail = true, view
  storage.setItem = (key, value) => { if (fail && key.includes('pending:')) { fail = false; throw Error('storage full') } originalSet(key, value) }
  const remote = { a: new Set(), b: new Set() }
  const request = async (path, options, token) => {
    if (path === '/api/my/saved') return { productIds: [...remote[token]] }
    remote[token].add(decodeURIComponent(path.split('/').at(-1))); return null
  }
  const sync = createSavedSync({ storage, request, onChange: next => { view = next } })
  sync.setSession({ userId: 'user-a', token: 'a' }); assert.ok(view.error)
  sync.setSession(null); assert.equal(view.ready, false)
  sync.toggle('new-guest'); assert.equal(storage.getItem('noor-saved'), '["guest"]')
  sync.setSession({ userId: 'user-b', token: 'b' }); await until(() => view.ready)
  assert.deepEqual([...remote.b], [])
  sync.setSession({ userId: 'user-a', token: 'a' }); await until(() => remote.a.has('guest'))
  assert.equal(storage.getItem('noor-saved'), '[]')
})

test('a refresh requested during an older fetch retrieves the newer server state', async () => {
  const storage = memoryStorage(), waiting = defer()
  let view, remote = ['old'], reads = 0
  const request = async () => { const snapshot = [...remote]; if (++reads === 1) await waiting.promise; return { productIds: snapshot } }
  const sync = createSavedSync({ storage, request, onChange: next => { view = next } })
  sync.setSession({ userId: 'u', token: 'token' })
  remote = ['new']; sync.refresh(); waiting.resolve()
  await until(() => reads === 2 && view.ready && view.items.includes('new'))
  assert.deepEqual(view.items, ['new'])
})

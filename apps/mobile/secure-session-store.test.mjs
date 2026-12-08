import test from 'node:test'
import assert from 'node:assert/strict'
import { createSecureSessionStore } from './secure-session-store.mjs'

test('a late expired-session cleanup cannot erase a newer login', async () => {
  let token = 'old'
  const storage = { getItemAsync: async () => token, setItemAsync: async (_, value) => { token = value }, deleteItemAsync: async () => { token = null } }
  const sessions = createSecureSessionStore(storage)
  await sessions.save('new')
  await sessions.clearIfMatches('old')
  assert.equal(await sessions.read(), 'new')
  await sessions.clearIfMatches('new')
  assert.equal(await sessions.read(), null)
})

test('a concurrent newer login survives an in-flight cleanup', async () => {
  let token = 'old', release
  const blocked = new Promise(resolve => { release = resolve })
  const storage = { getItemAsync: async () => { await blocked; return token }, setItemAsync: async (_, value) => { token = value }, deleteItemAsync: async () => { token = null } }
  const sessions = createSecureSessionStore(storage)
  const clear = sessions.clearIfMatches('old')
  const save = sessions.save('new')
  release()
  await Promise.all([clear, save])
  assert.equal(await sessions.read(), 'new')
})

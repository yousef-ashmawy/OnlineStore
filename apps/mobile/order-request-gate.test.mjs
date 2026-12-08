import test from 'node:test'
import assert from 'node:assert/strict'
import { createOrderRequestGate } from './order-request-gate.mjs'

test('logout blocks old callbacks, including requests started after sign-out', () => {
  const gate = createOrderRequestGate()
  gate.activate('alice')
  const inFlight = gate.start('alice')
  gate.clear()
  assert.equal(gate.isCurrent(inFlight), false)
  assert.equal(gate.start('alice'), null)
  gate.activate('bob')
  const current = gate.start('bob')
  assert.equal(gate.start('alice'), null)
  assert.equal(gate.isCurrent(inFlight), false)
  assert.equal(gate.isCurrent(current), true)
  assert.equal(gate.isActive('alice'), false)
})

test('newer order loads win and a restored session gets a new epoch', () => {
  const gate = createOrderRequestGate()
  gate.activate('one')
  const first = gate.start('one')
  const second = gate.start('one')
  assert.equal(gate.isCurrent(first), false)
  assert.equal(gate.isCurrent(second), true)
  gate.activate('one')
  assert.equal(gate.isCurrent(second), false)
  assert.equal(gate.isCurrent(gate.start('one')), true)
})

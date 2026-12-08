import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reconcileCart } from './cart.mjs'

test('reconciles restored cart quantities with current availability', () => {
  const products = [{ id: 'available', stock: 2 }, { id: 'large', stock: 200 }, { id: 'sold-out', stock: 0 }, { id: 'bad-quantity', stock: 5 }]
  assert.deepEqual(reconcileCart({ available: 5, large: 150, 'sold-out': 1, 'bad-quantity': '2', removed: 1 }, products), { available: 2, large: 99 })
  assert.deepEqual(reconcileCart({ available: 1 }, []), {})
  assert.deepEqual(reconcileCart(null, products), {})
})

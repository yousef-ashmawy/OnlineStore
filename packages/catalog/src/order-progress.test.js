import test from 'node:test'
import assert from 'node:assert/strict'
import { orderProgress } from './index.js'

test('marks only reached fulfilment stages for every known order status', () => {
  const orderedStages = ['pending', 'confirmed', 'shipped', 'delivered']
  for (const [current, status] of orderedStages.entries()) {
    const progress = orderProgress(status)
    assert.deepEqual(progress.map(step => step.id), orderedStages)
    assert.equal(progress[current].state, 'current')
    assert.ok(progress.slice(0, current).every(step => step.state === 'complete'))
    assert.ok(progress.slice(current + 1).every(step => step.state === 'upcoming'))
  }
})

test('uses Arabic labels and omits the timeline for cancelled and unknown statuses', () => {
  assert.deepEqual(orderProgress('shipped', 'ar')[2], {
    id: 'shipped', label: 'تم الشحن', state: 'current'
  })
  for (const status of ['cancelled', 'paid', 'unrecognized', undefined, null]) {
    assert.deepEqual(orderProgress(status), [])
  }
})

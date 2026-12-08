import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_COMPARE_PRODUCTS, reconcileCompareIds, toggleCompareProduct, comparisonProducts } from './index.js'

const items = [
  { id: 'a', name: 'Camera', price: 120, category: 'electronics', active: true, description: 'Compact camera', specifications: 'Colour: black' },
  { id: 'b', name: 'Bag', nameAr: 'حقيبة', price: 0, category: 'fashion', active: true, descriptionAr: 'جلد', specificationsAr: 'اللون: أسود' },
  { id: 'c', name: 'Cup', price: 30 },
  { id: 'd', name: 'Book', price: 40 },
  { id: 'e', name: 'Shirt', price: 50 },
  { id: 'inactive', name: 'Gone', active: false },
]

test('comparison selection stays ordered, unique, active and bounded', () => {
  assert.equal(MAX_COMPARE_PRODUCTS, 4)
  assert.deepEqual(reconcileCompareIds(['b', 'inactive', 'a', 'b', 'missing', 'c', 'd', 'e'], items), ['b', 'a', 'c', 'd'])
  assert.deepEqual(reconcileCompareIds(null, items), [])
  assert.deepEqual(reconcileCompareIds(['a'], null), [])
})

test('toggling adds and removes products and rejects a fifth or unavailable item', () => {
  const first = toggleCompareProduct([], 'a', items)
  assert.deepEqual(first, { productIds: ['a'], status: 'added' })
  assert.deepEqual(toggleCompareProduct(first.productIds, 'a', items), { productIds: [], status: 'removed' })
  assert.deepEqual(toggleCompareProduct(['a', 'b', 'c', 'd'], 'e', items), { productIds: ['a', 'b', 'c', 'd'], status: 'limit' })
  assert.deepEqual(toggleCompareProduct(['a', 'inactive'], 'inactive', items), { productIds: ['a'], status: 'unavailable' })
  assert.deepEqual(toggleCompareProduct(['a'], 'missing', items), { productIds: ['a'], status: 'unavailable' })
})

test('comparison uses actual product fields without inventing missing facts', () => {
  const [bag, camera] = comparisonProducts(['b', 'a'], items, 'ar')
  assert.equal(bag.name, 'حقيبة')
  assert.equal(bag.price, 0)
  assert.equal(bag.description, 'جلد')
  assert.equal(bag.specifications, 'اللون: أسود')
  assert.equal(bag.image, null)
  assert.equal(camera.description, null)
  assert.equal(camera.specifications, null)
  assert.deepEqual(comparisonProducts(['a'], null), [])
  assert.equal(comparisonProducts(['a'], [...items, { id: 'a', active: false, name: 'Wrong' }])[0].name, 'Camera')
})

test('known sample products can show their marked demo details', () => {
  const demo = { id: 'demo', name: 'Wireless noise-cancelling headphones', demo: true, price: 1799 }
  assert.ok(comparisonProducts(['demo'], [demo], 'en')[0].description)
  assert.equal(comparisonProducts(['demo'], [{ ...demo, demo: false }], 'en')[0].description, null)
  assert.equal(comparisonProducts(['demo'], [{ ...demo, description: 'Merchant text' }], 'ar')[0].description, null)
  assert.equal(comparisonProducts(['p1'], [{ ...demo, id: 'p1' }], 'ar')[0].name, 'سماعات لاسلكية عازلة للضوضاء')
  assert.equal(comparisonProducts(['p1'], [{ ...demo, id: 'p1', demo: false }], 'ar')[0].name, demo.name)
  assert.equal(comparisonProducts(['p1'], [{ ...demo, id: 'p1', nameAr: 'اسم البائع' }], 'ar')[0].name, 'اسم البائع')
})

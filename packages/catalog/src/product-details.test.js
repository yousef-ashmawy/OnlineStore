import test from 'node:test'
import assert from 'node:assert/strict'
import { productDescription, productSpecifications, relatedProducts } from './product-details.js'
import { products } from './index.js'
import { demoProducts } from '../../../apps/api/src/demo-products.js'

test('related products are from the same category and omit the current or inactive product', () => {
  const items = [{ id: 'a', category: 'home' }, { id: 'b', category: 'home' }, { id: 'c', category: 'home', active: false }, { id: 'd', category: 'sports' }]
  assert.deepEqual(relatedProducts(items, items[0]).map(item => item.id), ['b'])
  assert.deepEqual(relatedProducts(items, null), [])
})

test('each demonstration item has bilingual descriptions and specifications without affecting real products', () => {
  for (const item of [...products, ...demoProducts]) {
    const demo = { ...item, demo: true }
    for (const language of ['en', 'ar']) {
      assert.ok(productDescription(demo, language).length > 20, `${item.name} description ${language}`)
      assert.ok(productSpecifications(demo, language).includes(':'), `${item.name} specifications ${language}`)
    }
    assert.match(productSpecifications({ ...item, demo: false }, 'en'), /not added/)
  }
  assert.equal(productSpecifications({ demo: true, name: products[0].name, specificationsAr: 'اللون: أسود' }, 'ar'), 'اللون: أسود')
  assert.match(productSpecifications({ demo: true, name: products[0].name, specifications: 'Colour: black' }, 'ar'), /غير متوفرة/)
})

test('descriptions use the requested language without inventing product claims', () => {
  const product = { description: 'Cotton', descriptionAr: 'قطن' }
  assert.equal(productDescription(product, 'ar'), 'قطن')
  assert.equal(productDescription(product, 'en'), 'Cotton')
  assert.match(productDescription({ description: 'Cotton' }, 'ar'), /غير متوفر/)
  assert.match(productDescription({}, 'en'), /not added/)
})

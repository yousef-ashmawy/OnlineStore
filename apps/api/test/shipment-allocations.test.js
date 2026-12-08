import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateShipmentAllocations } from '../src/shipment-allocations.js'

const products=[{id:'one',seller_id:'s1'},{id:'two',seller_id:'s2'},{id:'platform',seller_id:null}]
const fulfillments=[{id:'f1',seller_id:'s1'},{id:'f2',seller_id:'s2'}]
const quote={currency:'EGP',lines:[{productId:'one',unitPrice:100,quantity:1},{productId:'two',unitPrice:100,quantity:2},{productId:'platform',unitPrice:300,quantity:1}],subtotalPiasters:60000,deliveryPiasters:7000,totalPiasters:67000,deliveryBreakdown:[{seller:{id:'s1'},feePiasters:5000},{seller:{id:'s2'},feePiasters:2000},{seller:null,feePiasters:0}]}

test('allocates immutable gross item and delivery shares without duplicating mixed-cart COD', () => {
  const rows=calculateShipmentAllocations(quote,products,fulfillments)
  assert.deepEqual(rows,[{sellerId:'s1',fulfillmentId:'f1',merchandisePiasters:10000,deliveryPiasters:5000,totalPiasters:15000},{sellerId:'s2',fulfillmentId:'f2',merchandisePiasters:20000,deliveryPiasters:2000,totalPiasters:22000},{sellerId:null,fulfillmentId:null,merchandisePiasters:30000,deliveryPiasters:0,totalPiasters:30000}])
  assert.equal(rows.reduce((total,row)=>total+row.totalPiasters,0),quote.totalPiasters)
})
test('rejects mismatched fees, missing sellers, duplicate lines and altered totals', () => {
  assert.throws(()=>calculateShipmentAllocations({...quote,totalPiasters:67001},products,fulfillments))
  assert.throws(()=>calculateShipmentAllocations({...quote,deliveryBreakdown:[quote.deliveryBreakdown[0],quote.deliveryBreakdown[0]]},products,fulfillments))
  assert.throws(()=>calculateShipmentAllocations(quote,products,fulfillments.slice(0,1)))
  assert.throws(()=>calculateShipmentAllocations({...quote,lines:[quote.lines[0],quote.lines[0]]},products,fulfillments))
})

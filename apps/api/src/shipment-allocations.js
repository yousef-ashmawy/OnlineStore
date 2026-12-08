import { randomUUID } from 'node:crypto'
import { AdminActionError } from './postgres-admin.js'

const policy='platform_collects_per_shipment'
const view = row => ({ id:row.id, sellerId:row.seller_id, fulfillmentId:row.fulfillment_id, merchandisePiasters:Number(row.merchandise_piasters), deliveryPiasters:Number(row.delivery_piasters), totalPiasters:Number(row.total_piasters) })
const add = (a,b) => { const result=a+b; if (!Number.isSafeInteger(result)) throw Error('Invalid shipment allocation.'); return result }

// Price ownership and delivery charges are captured under the checkout locks.
export function calculateShipmentAllocations(quote,productRows,fulfillments) {
  if (!quote || quote.currency !== 'EGP' || !Array.isArray(quote.lines) || !Array.isArray(productRows) || !Array.isArray(fulfillments)) throw Error('Invalid shipment allocation.')
  const products=new Map(productRows.map(row=>[row.id,row]))
  const hasSeller=productRows.some(row=>!!row.seller_id)
  if (!hasSeller) { if (fulfillments.length) throw Error('Invalid shipment allocation.'); return [] }
  if (!Array.isArray(quote.deliveryBreakdown)) throw Error('Invalid shipment allocation.')
  const groups=new Map(), seen=new Set(), fees=new Map(), owners=new Map()
  for (const fulfillment of fulfillments) { if (!fulfillment.seller_id || owners.has(fulfillment.seller_id)) throw Error('Invalid shipment allocation.'); owners.set(fulfillment.seller_id,fulfillment.id) }
  for (const line of quote.lines) {
    const row=products.get(line.productId)
    if (!row || seen.has(line.productId) || !Number.isSafeInteger(line.unitPrice) || line.unitPrice<1 || !Number.isSafeInteger(line.quantity) || line.quantity<1) throw Error('Invalid shipment allocation.')
    seen.add(line.productId)
    const owner=row.seller_id || null, amount=line.unitPrice*line.quantity*100
    if (!Number.isSafeInteger(amount) || (owner && !owners.has(owner))) throw Error('Invalid shipment allocation.')
    groups.set(owner,add(groups.get(owner)||0,amount))
  }
  if (seen.size !== products.size || owners.size !== [...groups.keys()].filter(Boolean).length) throw Error('Invalid shipment allocation.')
  for (const entry of quote.deliveryBreakdown) {
    const owner=entry?.seller?.id || null
    if (fees.has(owner) || !groups.has(owner) || !Number.isSafeInteger(entry.feePiasters) || entry.feePiasters<0) throw Error('Invalid shipment allocation.')
    fees.set(owner,entry.feePiasters)
  }
  if (fees.size !== groups.size) throw Error('Invalid shipment allocation.')
  const result=[...groups].map(([sellerId,merchandisePiasters]) => ({ sellerId,fulfillmentId:sellerId ? owners.get(sellerId) : null,merchandisePiasters,deliveryPiasters:fees.get(sellerId),totalPiasters:add(merchandisePiasters,fees.get(sellerId)) }))
  const merchandise=result.reduce((sum,row)=>add(sum,row.merchandisePiasters),0), delivery=result.reduce((sum,row)=>add(sum,row.deliveryPiasters),0), total=add(merchandise,delivery)
  if (merchandise !== quote.subtotalPiasters || delivery !== quote.deliveryPiasters || total !== quote.totalPiasters || total<1) throw Error('Invalid shipment allocation.')
  return result
}
export async function createShipmentAllocations(client,orderId,quote,productRows,createdAt) {
  const fulfillments=(await client.query('SELECT id,seller_id FROM seller_fulfillments WHERE order_id=$1',[orderId])).rows
  const allocations=calculateShipmentAllocations(quote,productRows,fulfillments)
  for (const row of allocations) await client.query('INSERT INTO shipment_allocations (id,order_id,seller_id,fulfillment_id,merchandise_piasters,delivery_piasters,total_piasters,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),orderId,row.sellerId,row.fulfillmentId,row.merchandisePiasters,row.deliveryPiasters,row.totalPiasters,createdAt])
  if (allocations.some(row=>row.sellerId===null)) await client.query("INSERT INTO platform_fulfillments (order_id,status,created_at,updated_at) VALUES ($1,'pending',$2,$2)",[orderId,createdAt])
}
async function transaction(pool,fn) { const client=await pool.connect(); try { await client.query('BEGIN'); const value=await fn(client); await client.query('COMMIT'); return value } catch(err) { await client.query('ROLLBACK').catch(()=>{}); throw err } finally { client.release() } }
async function allocationDetails(client,orderId,locked=false) {
  const order=(await client.query('SELECT id,egypt_quote,payment_method,production_checkout,status FROM orders WHERE id=$1'+(locked?' FOR UPDATE':''),[orderId])).rows[0]
  if (!order) throw new AdminActionError(404,'Order not found.')
  let quote; try { quote=JSON.parse(order.egypt_quote) } catch { throw new AdminActionError(409,'Shipment allocation is unavailable.') }
  const rows=(await client.query('SELECT * FROM shipment_allocations WHERE order_id=$1 ORDER BY seller_id NULLS FIRST,id',[orderId])).rows
  const review=(await client.query('SELECT policy,total_piasters,reviewed_at FROM shipment_allocation_reviews WHERE order_id=$1',[orderId])).rows[0]
  if (!rows.length || quote?.currency !== 'EGP' || !Number.isSafeInteger(quote.totalPiasters)) throw new AdminActionError(409,'Shipment allocation is unavailable.')
  let sum=0; for (const row of rows) { const merchandise=Number(row.merchandise_piasters),delivery=Number(row.delivery_piasters),total=Number(row.total_piasters); if (!Number.isSafeInteger(merchandise) || !Number.isSafeInteger(delivery) || !Number.isSafeInteger(total) || total!==merchandise+delivery) throw new AdminActionError(409,'Shipment allocation requires review.'); sum=add(sum,total) }
  if (sum !== quote.totalPiasters || (review && (Number(review.total_piasters)!==sum || review.policy!==policy))) throw new AdminActionError(409,'Shipment allocation requires review.')
  return {order,quote,rows,review,totalPiasters:sum}
}
export async function getShipmentAllocations(pool,orderId) {
  const data=await allocationDetails(pool,orderId)
  return {orderId,totalPiasters:data.totalPiasters,paymentMethod:data.order.payment_method,status:data.order.status,productionCheckout:!!data.order.production_checkout,allocations:data.rows.map(view),review:data.review?{policy:data.review.policy,reviewedAt:data.review.reviewed_at}:null}
}
export async function reviewShipmentAllocations(pool,actor,orderId,input) {
  if (!input || Object.keys(input).some(key=>!['checkedAllocation','expectedTotalPiasters','policy'].includes(key)) || input.checkedAllocation!==true || input.policy!==policy || !Number.isSafeInteger(input.expectedTotalPiasters) || input.expectedTotalPiasters<1) throw new AdminActionError(400,'Confirm the shipment collection allocation and total.')
  return transaction(pool,async client => {
    const data=await allocationDetails(client,orderId,true)
    if (data.order.status==='cancelled' || data.totalPiasters!==input.expectedTotalPiasters) throw new AdminActionError(409,'Shipment allocation changed or the order is cancelled.')
    if (!data.review) { const now=new Date().toISOString(); await client.query('INSERT INTO shipment_allocation_reviews (order_id,reviewed_by,total_piasters,policy,reviewed_at) VALUES ($1,$2,$3,$4,$5)',[orderId,actor,data.totalPiasters,policy,now]); await client.query('INSERT INTO audit_log VALUES ($1,$2,$3,$4,$5)',[randomUUID(),actor,'shipment_allocation.reviewed',orderId,now]) }
    return getShipmentAllocations(client,orderId)
  })
}
export async function reviewedShipmentAllocation(client,orderId,fulfillmentId=null) {
  const data=await allocationDetails(client,orderId)
  if (!data.review) throw new AdminActionError(409,'The store must review shipment collection allocations first.')
  const row=data.rows.find(item=>item.fulfillment_id===fulfillmentId)
  if (!row) throw new AdminActionError(409,'Shipment allocation is unavailable.')
  return { ...view(row), order:data.order, quote:data.quote }
}
// A prepaid carrier order must never collect a second payment. Only a paid,
// correlated live Paymob transaction permits zero COD; test/simulated modes do not.
export async function shipmentCollectionPiasters(client,order,allocation,allowPrepaid) {
  if (!order?.production_checkout || !Number.isSafeInteger(allocation?.totalPiasters) || allocation.totalPiasters < 1 || allocation.totalPiasters > 3000000) throw new AdminActionError(409,'This shipment collection amount is unavailable or exceeds Bosta limits.')
  if (order.payment_method === 'cash_on_delivery') return allocation.totalPiasters
  if (order.payment_method !== 'paymob' || order.payment_mode !== 'live' || !allowPrepaid) throw new AdminActionError(409,'Prepaid courier booking is unavailable for this payment mode.')
  const paid=(await client.query("SELECT 1 FROM paymob_attempts a WHERE a.order_id=$1 AND a.state='paid' AND a.provider_mode='live' AND a.amount_piasters=$2 AND EXISTS (SELECT 1 FROM paymob_transactions t WHERE t.order_id=a.order_id AND t.outcome='paid')",[order.id,allocation.quote.totalPiasters])).rowCount
  if (!paid) throw new AdminActionError(409,'A verified live online payment is required before prepaid courier booking.')
  return 0
}

export class CartPricingError extends Error {}

export function validCartItems(items) {
  return Array.isArray(items) && items.length > 0 && items.length <= 50 &&
    items.every(item => item && typeof item.productId === 'string' &&
      Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99) &&
    new Set(items.map(item => item.productId)).size === items.length
}

export async function readEgyptCart(db, productIds, lockProducts = false) {
  const { rows } = await db.query(`
    SELECT p.*, owner.id AS seller_id, owner.name AS seller_name, owner.delivery_fee_egp, owner.status AS seller_status
    FROM products p
    LEFT JOIN seller_products listing ON listing.product_id=p.id
    LEFT JOIN seller_accounts owner ON owner.id=listing.seller_id
    WHERE p.id=ANY($1::text[])
    ORDER BY p.id ${lockProducts ? 'FOR UPDATE OF p' : ''}
  `, [productIds])
  return rows
}

export function priceEgyptCart(items, productRows, { feeEgp, deliveryVatBps, paymentMethods, paymentMode }) {
  const byId = new Map(productRows.map(row => [row.id, row]))
  const deliveryBySeller = new Map()
  const lines = items.map(({ productId, quantity }) => {
    const row = byId.get(productId)
    if (!row || row.active !== 1 || (row.seller_id && row.seller_status !== 'active')) {
      throw new CartPricingError('A product is unavailable in Egypt.')
    }
    if (row.stock < quantity) throw new CartPricingError('Not enough stock for one or more products.')
    const product = JSON.parse(row.data)
    if (!Number.isSafeInteger(product.egpPrice) || product.egpPrice < 1 || product.egpPrice > 1000000) {
      throw new CartPricingError('A product is unavailable in Egypt.')
    }
    const vatBps = Number.isSafeInteger(product.egyptVatBps) ? product.egyptVatBps : 1400
    if (vatBps < 0 || vatBps > 10000) throw Error('Invalid product VAT')
    const sellerId = row.seller_id || null
    if (!deliveryBySeller.has(sellerId)) {
      deliveryBySeller.set(sellerId, {
        seller: sellerId ? { id: sellerId, name: row.seller_name } : null,
        feePiasters: (row.delivery_fee_egp ?? feeEgp) * 100,
      })
    }
    const gross = product.egpPrice * 100 * quantity
    return {
      productId: product.id, name: product.name, ...(product.nameAr ? { nameAr: product.nameAr } : {}),
      unitPrice: product.egpPrice, quantity, vatBps,
      vatPiasters: Math.round(gross * vatBps / (10000 + vatBps)),
    }
  })
  const subtotalPiasters = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity * 100, 0)
  const deliveryBreakdown = [...deliveryBySeller.values()]
  const deliveryPiasters = deliveryBreakdown.reduce((sum, shipment) => sum + shipment.feePiasters, 0)
  const vatPiasters = lines.reduce((sum, line) => sum + line.vatPiasters, 0) +
    Math.round(deliveryPiasters * deliveryVatBps / (10000 + deliveryVatBps))
  const hasSeller = deliveryBreakdown.some(shipment => shipment.seller !== null)
  return {
    currency: 'EGP', lines, subtotalPiasters, deliveryPiasters, vatPiasters,
    totalPiasters: subtotalPiasters + deliveryPiasters, vatIncluded: true,
    deliveryMethod: 'standard_manual', paymentMethods, ...(paymentMode ? { paymentMode } : {}),
    ...(hasSeller ? { deliveryBreakdown } : {}),
  }
}

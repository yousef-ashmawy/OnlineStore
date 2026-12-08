// Retain only quantities that can be ordered from the current catalog.
export function reconcileCart(cart, products) {
  if (!cart || typeof cart !== 'object' || Array.isArray(cart) || !Array.isArray(products)) return {}
  const available = new Map(products.map(product => [product.id, product]))
  return Object.fromEntries(Object.entries(cart).flatMap(([id, quantity]) => {
    const product = available.get(id)
    if (!product || !Number.isInteger(quantity) || quantity < 1 || !Number.isInteger(product.stock) || product.stock < 1) return []
    return [[id, Math.min(quantity, product.stock, 99)]]
  }))
}

import { demoProductDetails } from './demo-product-details.js'

// Related items are selected only from the active catalog.
export function relatedProducts(products, selected, limit = 6) {
  if (!selected || !Array.isArray(products)) return []
  return products.filter(product => product.id !== selected.id && product.category === selected.category && product.active !== false).slice(0, limit)
}

export function productDescription(product, language) {
  const demo = product.demo === true ? demoProductDetails[product.name] : undefined
  if (language === 'ar') return product.descriptionAr?.trim() || (product.description?.trim() ? 'الوصف العربي غير متوفر حالياً.' : demo?.descriptionAr || 'لم يضف البائع وصفاً لهذا المنتج بعد.')
  return product.description?.trim() || (product.descriptionAr?.trim() ? 'The English description is not available yet.' : demo?.description || 'The seller has not added a description for this product yet.')
}

export function productSpecifications(product, language) {
  const demo = product.demo === true ? demoProductDetails[product.name] : undefined
  if (language === 'ar') return product.specificationsAr?.trim() || (product.specifications?.trim() ? 'المواصفات العربية غير متوفرة حالياً.' : demo?.specificationsAr || 'لم يضف البائع المواصفات بعد.')
  return product.specifications?.trim() || (product.specificationsAr?.trim() ? 'English specifications are not available yet.' : demo?.specifications || 'The seller has not added specifications yet.')
}

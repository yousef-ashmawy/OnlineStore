// Prices and checkout totals are displayed consistently on both storefronts.
export function formatEgyptPrice(value, language = 'en') {
  const formatted = Number(value).toLocaleString(language === 'ar' ? 'ar-EG' : 'en-EG', { maximumFractionDigits: 2 })
  return language === 'ar' ? `${formatted} ج.م` : `EGP ${formatted}`
}

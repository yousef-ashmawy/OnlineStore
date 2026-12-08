export function administrationPortal(apiOrigin, role, sellerStatus) {
  const kind = role === 'admin' ? 'site' : sellerStatus === 'active' ? 'seller' : null
  if (!kind) return null

  // The standalone Android demo reaches the API and storefront through separate ports.
  const demo = /^http:\/\/127\.0\.0\.1:(?:4195|4196)$/.test(apiOrigin)
  const origin = demo ? 'http://127.0.0.1:5189' : apiOrigin
  if (!demo && !/^https:\/\/[a-z\d.-]+(?::\d+)?$/i.test(origin)) return null

  return { kind, url: origin + (kind === 'site' ? '/admin.html' : '/seller.html') }
}

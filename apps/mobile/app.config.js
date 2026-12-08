function isProductionOrigin(value) {
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
    return url.protocol === 'https:' && url.origin === value &&
      hostname.includes('.') && !hostname.endsWith('.localhost') && hostname !== 'localhost' &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) &&
      !/\.(?:test|invalid|example|local)$/.test(hostname)
  } catch {
    return false
  }
}

module.exports = ({ config }) => {
  if (process.env.EAS_BUILD_PROFILE !== 'production' && process.env.ZANQELA_APP_VARIANT !== 'production') return config
  const origin = process.env.EXPO_PUBLIC_API_URL
  if (!isProductionOrigin(origin)) throw Error('Production Zanqela builds require EXPO_PUBLIC_API_URL set to the HTTPS storefront origin, without a trailing slash.')
  return {
    ...config,
    slug: 'zanqela',
    android: { ...config.android, package: 'com.zanqela.store' },
    ios: { ...config.ios, bundleIdentifier: 'com.zanqela.store' },
  }
}

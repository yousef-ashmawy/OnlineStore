// Normalize numerals commonly used by Arabic-speaking customers before sending
// phone numbers to the API and delivery providers, which expect ASCII digits.
export function normalizeCheckoutPhone(value) {
  return String(value ?? '').replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)).trim()
}

export function validCheckoutPhone(value) {
  const normalized = normalizeCheckoutPhone(value)
  return /^[+0-9 ()-]{7,25}$/.test(normalized) && normalized.replace(/\D/g, '').length >= 7
}

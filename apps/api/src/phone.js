// Normalize digits used in Arabic and Persian input before validating or
// forwarding a customer's phone number to a payment or delivery provider.
export function normalizePhone(value) {
  if (typeof value !== 'string') return value
  return value.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)).trim()
}

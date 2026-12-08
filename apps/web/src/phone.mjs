// Preserve the customer's formatting while converting the two common Arabic
// digit sets to the ASCII digits accepted by the checkout API.
export function normalizePhoneDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
}

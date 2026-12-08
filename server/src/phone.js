export const internationalPhonePattern = /^\+[1-9]\d{7,14}$/

export function normalizePhone(value) {
  if (typeof value !== 'string') return null

  const phone = value.trim().replace(/[ ().-]/g, '')
  return internationalPhonePattern.test(phone) ? phone : null
}

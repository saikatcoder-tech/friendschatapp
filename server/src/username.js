export const usernamePattern = /^[a-z0-9_]{3,30}$/

export function normalizeUsername(value) {
  if (typeof value !== 'string') return null

  const username = value.trim().toLowerCase()
  return usernamePattern.test(username) ? username : null
}

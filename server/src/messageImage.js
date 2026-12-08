export const MAX_IMAGE_BYTES = 256 * 1024
const prefix = 'data:image/jpeg;base64,'

export function isMessageImage(value) {
  if (typeof value !== 'string' || !value.startsWith(prefix) ||
    value.length > prefix.length + Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return false
  const encoded = value.slice(prefix.length)
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.length >= 5 && bytes.length <= MAX_IMAGE_BYTES &&
    bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes.at(-2) === 255 && bytes.at(-1) === 217
}

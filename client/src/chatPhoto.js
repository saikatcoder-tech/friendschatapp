const maxBytes = 256 * 1024

export function encodeChatPhoto(source, width, height) {
  if (!width || !height) throw new Error('This photo is not ready yet.')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Could not prepare this photo in your browser.')

  for (const size of [1280, 960, 720, 512]) {
    const scale = Math.min(1, size / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.8)
    if (data.startsWith('data:image/jpeg;base64,') && atob(data.split(',')[1]).length <= maxBytes) return data
  }
  throw new Error('Could not compress this photo. Try a different image.')
}

export async function readChatPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG, or WebP photo up to 20 MB.')
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Could not open this photo.')
  })
  try {
    return encodeChatPhoto(bitmap, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}

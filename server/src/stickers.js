export const stickers = [
  { id: 'hello', label: 'Hey!', emoji: '👋', color: 'mint' },
  { id: 'love', label: 'With love', emoji: '💚', color: 'pink' },
  { id: 'cheer', label: 'Woohoo!', emoji: '🎉', color: 'gold' },
  { id: 'thanks', label: 'Thank you', emoji: '🙌', color: 'lavender' },
  { id: 'laugh', label: 'Too funny', emoji: '😂', color: 'gold' },
  { id: 'night', label: 'Good night', emoji: '🌙', color: 'lavender' },
]

export const stickerById = new Map(stickers.map(sticker => [sticker.id, sticker]))

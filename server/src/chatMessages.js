import mongoose from 'mongoose'
import Conversation from './models/Conversation.js'
import Message, { MAX_MESSAGE_LENGTH } from './models/Message.js'
import { stickerById } from './stickers.js'
import { isMessageImage } from './messageImage.js'

export const invalidMessageText = `text must contain 1 to ${MAX_MESSAGE_LENGTH} characters.`

export function isConversationId(value) {
  return typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value)
}

export function isParticipant(conversationId, userId) {
  return Conversation.exists({ _id: conversationId, participants: userId })
}

export function messageContent(payload) {
  if (payload?.image !== undefined) {
    return payload.text === undefined && payload.stickerId === undefined && isMessageImage(payload.image)
      ? { image: payload.image }
      : { error: 'Send one JPEG photo up to 256 KB, without text or a sticker.' }
  }
  if (payload?.stickerId !== undefined) {
    return payload.text === undefined && stickerById.has(payload.stickerId)
      ? { stickerId: payload.stickerId }
      : { error: 'Choose a valid sticker or send text, not both.' }
  }
  const text = typeof payload?.text === 'string' ? payload.text.trim() : ''
  return text.length > 0 && text.length <= MAX_MESSAGE_LENGTH ? { text } : { error: invalidMessageText }
}

export function publicMessage(message) {
  return {
    id: message.id,
    conversationId: String(message.conversation),
    senderId: String(message.sender),
    ...(message.deletedAt ? { deletedAt: message.deletedAt }
      : message.image ? { image: message.image }
        : message.stickerId ? { sticker: stickerById.get(message.stickerId) } : { text: message.text }),
    ...(message.editedAt && !message.deletedAt ? { editedAt: message.editedAt } : {}),
    ...(message.revision ? { revision: message.revision } : {}),
    createdAt: message.createdAt,
  }
}

export async function saveMessage(conversationId, userId, content) {
  return mongoose.connection.transaction(async session => {
    // Write to the same conversation that full deletion removes, so concurrent sends cannot leave orphan messages.
    const result = await Conversation.updateOne({ _id: conversationId, participants: userId },
      { $currentDate: { lastMessageAt: true } }, { session })
    if (!result.matchedCount) return null
    const [message] = await Message.create([{ conversation: conversationId, sender: userId, ...content }], { session })
    return publicMessage(message)
  })
}

export function broadcastMessage(io, message, event = 'message:new') {
  io.to(conversationRoom(message.conversationId)).emit(event, message)
}

export function conversationRoom(conversationId) {
  return `conversation:${conversationId.toLowerCase()}`
}

export function userRoom(userId) {
  return `user:${userId}`
}

export function presenceRoom(userId) {
  return `presence:${userId}`
}

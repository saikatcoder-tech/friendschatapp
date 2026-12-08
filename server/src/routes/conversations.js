import express from 'express'
import mongoose from 'mongoose'
import {
  broadcastMessage, conversationRoom, invalidMessageText, isConversationId, isParticipant,
  messageContent, presenceRoom, publicMessage, saveMessage, userRoom,
} from '../chatMessages.js'
import requireAuth from '../middleware/requireAuth.js'
import Conversation, { getParticipantKey } from '../models/Conversation.js'
import Message from '../models/Message.js'
import User from '../models/User.js'
import { stickers } from '../stickers.js'

const router = express.Router()
router.use(requireAuth)

function publicConversation(conversation) {
  return { id: conversation.id, participantIds: conversation.participants.map(String) }
}

router.post('/', express.json({ limit: '4kb' }), async (req, res) => {
  const { userId: otherUserId } = req.body ?? {}
  if (typeof otherUserId !== 'string' || !/^[0-9a-f]{24}$/i.test(otherUserId)) {
    return res.status(400).json({ error: 'A valid userId is required.' })
  }

  const otherId = otherUserId.toLowerCase()
  if (otherId === req.userId) {
    return res.status(400).json({ error: 'You cannot start a conversation with yourself.' })
  }
  if (!await User.exists({ _id: otherId })) {
    return res.status(404).json({ error: 'User not found.' })
  }

  const participants = [req.userId, otherId]
  const participantKey = getParticipantKey(...participants)
  const existing = await Conversation.findOne({ participantKey })
  if (existing) return res.json(publicConversation(existing))

  let conversation
  try {
    conversation = await Conversation.create({ participants })
  } catch (error) {
    if (error.code !== 11000 || error.keyPattern?.participantKey !== 1) throw error
    // Another request created this pair after the lookup.
    const winner = await Conversation.findOne({ participantKey })
    if (!winner) throw error
    return res.json(publicConversation(winner))
  }
  const chat = publicConversation(conversation)
  req.app.locals.io?.to(chat.participantIds.map(userRoom)).emit('conversation:new', { id: chat.id })
  res.status(201).json(chat)
})

router.get('/stickers', (_req, res) => res.json(stickers))

router.get('/', async (req, res) => {
  const conversations = await Conversation.find({ participants: req.userId }, '_id participants', { sort: { _id: -1 } })
  const chats = conversations.map(publicConversation)
  const peerId = chat => chat.participantIds.find(id => id !== req.userId)
  const ids = [...new Set(chats.map(peerId))]
  const peers = ids.length ? await User.find({ _id: { $in: ids } }, 'username displayName avatar') : []
  const profiles = new Map(peers.map(({ id, username, displayName, avatar }) =>
    [id, { id, username, displayName, avatar }]))
  res.json(chats.map(chat => ({ ...chat, friend: profiles.get(peerId(chat)) ?? null })))
})

async function requireParticipant(req, res, next) {
  const { conversationId } = req.params
  if (!isConversationId(conversationId)) {
    return res.status(400).json({ error: 'A valid conversation ID is required.' })
  }

  if (!await isParticipant(conversationId, req.userId)) {
    return res.status(404).json({ error: 'Conversation not found.' })
  }
  next()
}

router.delete('/:conversationId', async (req, res) => {
  const { conversationId } = req.params
  if (!isConversationId(conversationId)) return res.status(400).json({ error: 'A valid conversation ID is required.' })
  const chat = await mongoose.connection.transaction(async session => {
    const removed = await Conversation.findOneAndDelete({ _id: conversationId, participants: req.userId }, { session })
    if (!removed) return null
    await Message.deleteMany({ conversation: conversationId }, { session })
    return publicConversation(removed)
  })
  if (!chat) return res.status(404).json({ error: 'Conversation not found.' })
  const io = req.app.locals.io
  io?.to(chat.participantIds.map(userRoom)).emit('conversation:deleted', { id: chat.id })
  const room = conversationRoom(chat.id)
  io?.in(room).socketsLeave([room, ...chat.participantIds.map(presenceRoom)])
  res.status(204).end()
})

router.route('/:conversationId/messages')
  .all(requireParticipant)
  .get(async (req, res) => {
    const { limit = '50' } = req.query
    if (typeof limit !== 'string' || !/^(?:[1-9][0-9]?|100)$/.test(limit)) {
      return res.status(400).json({ error: 'limit must be an integer from 1 to 100.' })
    }

    // Fetch the newest batch, then put it in display order.
    const messages = await Message.find({ conversation: req.params.conversationId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(Number(limit))
    res.json(messages.reverse().map(publicMessage))
  })
  .post(express.json({ limit: '360kb' }), async (req, res) => {
    const content = messageContent(req.body)
    if (content.error) return res.status(400).json({ error: content.error })

    const message = await saveMessage(req.params.conversationId, req.userId, content)
    if (!message) return res.status(404).json({ error: 'Conversation not found.' })
    if (req.app.locals.io) broadcastMessage(req.app.locals.io, message)
    res.status(201).json(message)
  })

router.route('/:conversationId/messages/:messageId')
  .all(requireParticipant, (req, res, next) => {
    if (!isConversationId(req.params.messageId)) return res.status(400).json({ error: 'A valid message ID is required.' })
    next()
  })
  .patch(express.json({ limit: '16kb' }), async (req, res) => {
    const { text } = messageContent({ text: req.body?.text })
    if (!text) return res.status(400).json({ error: invalidMessageText })
    await changeMessage(req, res, { $set: { text, editedAt: new Date() } }, { text: { $type: 'string' } })
  })
  .delete(async (req, res) => {
    await changeMessage(req, res, {
      $set: { deletedAt: new Date() },
      $unset: { text: '', image: '', stickerId: '', editedAt: '' },
    })
  })

async function changeMessage(req, res, update, extraFilter = {}) {
  const { conversationId, messageId } = req.params
  const message = await Message.findOneAndUpdate({
    _id: messageId, conversation: conversationId, sender: req.userId, deletedAt: null, ...extraFilter,
  }, { ...update, $inc: { revision: 1 } }, { returnDocument: 'after' })
  if (!message) return res.status(404).json({ error: 'No matching message you can change.' })
  const result = publicMessage(message)
  if (req.app.locals.io) broadcastMessage(req.app.locals.io, result, 'message:updated')
  res.json(result)
}

export default router

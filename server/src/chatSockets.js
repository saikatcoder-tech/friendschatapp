import jwt from 'jsonwebtoken'
import { Server } from 'socket.io'
import verifyAccessToken from './auth/verifyAccessToken.js'
import {
  broadcastMessage, conversationRoom, isConversationId,
  isParticipant, messageContent, presenceRoom, saveMessage, userRoom,
} from './chatMessages.js'
import Conversation from './models/Conversation.js'
import User from './models/User.js'

export default function attachChatSockets(httpServer, clientOrigin) {
  const io = new Server(httpServer, { cors: { origin: clientOrigin } })
  const presence = new Map()

  io.use((socket, next) => {
    const { token } = socket.handshake.auth
    if (typeof token !== 'string' || !token) return next(new Error('An access token is required.'))

    try {
      socket.data.access = verifyAccessToken(token)
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError) return next(new Error('Invalid or expired token.'))
      console.error('Socket authentication failed:', error)
      return next(new Error('Socket authentication failed.'))
    }
    next()
  })

  io.on('connection', socket => {
    const { sub: userId, exp } = socket.data.access
    socket.join(userRoom(userId))
    const state = presence.get(userId) ?? { count: 0, pending: Promise.resolve() }
    presence.set(userId, state)
    let selection = null
    let activeRoom = null

    function updatePresence(fields) {
      if (fields.lastSeen) state.lastSeen = fields.lastSeen
      io.to(presenceRoom(userId)).emit('presence:update', { userId, ...fields })
      // Serialize writes so a quick reconnect cannot leave a user marked offline.
      const update = state.pending
        .then(() => User.updateOne({ _id: userId }, { $set: fields }))
        .catch(error => console.error('Could not update socket presence:', error))
      state.pending = update
      void update.then(() => {
        if (state.count === 0 && state.pending === update) presence.delete(userId)
      })
    }

    if (++state.count === 1) updatePresence({ online: true })

    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, Math.min(exp * 1000 - Date.now(), 2147483647)))
    socket.once('disconnecting', stopTyping)
    socket.once('disconnect', () => {
      clearTimeout(expiry)
      if (--state.count === 0) updatePresence({ online: false, lastSeen: new Date() })
    })

    function leaveActiveRoom() {
      if (!activeRoom) return
      stopTyping()
      socket.leave(conversationRoom(activeRoom.conversationId))
      socket.leave(presenceRoom(activeRoom.friendId))
      activeRoom = null
    }

    function stopTyping() {
      if (activeRoom?.typing && socket.rooms.has(conversationRoom(activeRoom.conversationId))) publishTyping(false)
    }

    function publishTyping(typing) {
      activeRoom.typing = typing
      activeRoom.lastTypingAt = Date.now()
      io.to(userRoom(activeRoom.friendId)).emit('typing:update', {
        conversationId: activeRoom.conversationId, userId, typing,
      })
    }

    function onConversationEvent(event, handler) {
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : result => {
          if (!result.ok) socket.emit('chat:error', { event, error: result.error })
        }
        try {
          const conversationId = payload?.conversationId
          if (!isConversationId(conversationId)) return reply({ ok: false, error: 'A valid conversation ID is required.' })
          reply(await handler(conversationId.toLowerCase(), payload))
        } catch (error) {
          console.error(`Socket event ${event} failed:`, error)
          reply({ ok: false, error: 'Could not complete the request.' })
        }
      })
    }

    onConversationEvent('conversation:join', async conversationId => {
      const requested = { conversationId }
      selection = requested
      const conversation = await Conversation.findOne({ _id: conversationId, participants: userId }, 'participants')
      if (!conversation) return { ok: false, error: 'Conversation not found.' }

      const friendId = conversation.participants.map(String).find(id => id !== userId)
      const friend = await User.findById(friendId, 'lastSeen')
      if (!friend) return { ok: false, error: 'Friend not found.' }
      if (!socket.connected || selection !== requested) return { ok: false, error: 'Conversation selection changed.' }

      leaveActiveRoom()
      socket.join([conversationRoom(conversationId), presenceRoom(friendId)])
      activeRoom = { conversationId, friendId }
      const friendState = presence.get(friendId)
      return {
        ok: true,
        presence: { userId: friendId, online: !!friendState?.count, lastSeen: friendState?.lastSeen ?? friend.lastSeen ?? null },
      }
    })

    onConversationEvent('conversation:leave', conversationId => {
      if (selection?.conversationId === conversationId) selection = null
      if (activeRoom?.conversationId === conversationId) leaveActiveRoom()
      return { ok: true }
    })

    onConversationEvent('typing:set', (conversationId, { typing }) => {
      if (activeRoom?.conversationId !== conversationId || !socket.rooms.has(conversationRoom(conversationId)) ||
        typeof typing !== 'boolean') {
        return { ok: false, error: 'Join the conversation before sharing typing status.' }
      }
      if (typing === activeRoom.typing && (!typing || Date.now() - activeRoom.lastTypingAt < 500)) {
        return { ok: true }
      }
      publishTyping(typing)
      return { ok: true }
    })

    onConversationEvent('message:send', async (conversationId, payload) => {
      if (!await isParticipant(conversationId, userId)) return { ok: false, error: 'Conversation not found.' }
      if (!socket.connected) return { ok: false, error: 'Socket disconnected.' }
      const content = messageContent(payload)
      if (content.error) return { ok: false, error: content.error }
      const message = await saveMessage(conversationId, userId, content)
      if (!message) return { ok: false, error: 'Conversation not found.' }
      broadcastMessage(io, message)
      return { ok: true, message }
    })
  })

  return io
}

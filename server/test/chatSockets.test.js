import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import mongoose, { Types } from 'mongoose'
import attachChatSockets from '../src/chatSockets.js'
import Conversation from '../src/models/Conversation.js'
import Message from '../src/models/Message.js'
import User from '../src/models/User.js'
import conversations from '../src/routes/conversations.js'

test('sockets enforce membership, deliver saved messages, and track the last connection', { timeout: 10000 }, async t => {
  const secret = randomBytes(32).toString('hex')
  const oldSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = secret
  t.after(() => {
    if (oldSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldSecret
  })
  const [alice, bob, outsider, conversationId] = Array.from({ length: 4 }, () => new Types.ObjectId().toString())
  const token = userId => jwt.sign({}, secret, { subject: userId, expiresIn: '1h' })
  t.mock.method(Conversation, 'exists', async ({ _id, participants }) =>
    _id.toLowerCase() === conversationId && [alice, bob].includes(participants))
  t.mock.method(Conversation, 'findOne', async ({ _id, participants }) =>
    _id === conversationId && [alice, bob].includes(participants) ? { participants: [alice, bob] } : null)
  t.mock.method(Conversation, 'create', async ({ participants }) => new Conversation({ _id: conversationId, participants }))
  t.mock.method(User, 'exists', async ({ _id }) => _id === bob)
  t.mock.method(User, 'findById', async () => ({ lastSeen: null }))
  const presence = t.mock.method(User, 'updateOne', async () => {})
  const session = {}
  t.mock.method(mongoose.connection, 'transaction', async work => work(session))
  t.mock.method(Conversation, 'updateOne', async (_filter, _update, options) => {
    assert.equal(options.session, session)
    return { matchedCount: 1 }
  })
  t.mock.method(Conversation, 'findOneAndDelete', async ({ participants }, options) => {
    assert.equal(options.session, session)
    return participants === bob ? new Conversation({ _id: conversationId, participants: [alice, bob] }) : null
  })
  t.mock.method(Message, 'deleteMany', async () => {})
  const written = []
  const save = t.mock.method(Message, 'create', async ([data], options) => {
    assert.equal(options.session, session)
    const message = new Message(data)
    await message.validate()
    written.push(message)
    return [message]
  })
  t.mock.method(Message, 'findOneAndUpdate', async ({ _id, sender }, { $set }) => {
    const message = written.find(item => item.id === _id && item.sender.equals(sender))
    if (!message) return null
    message.set($set)
    message.revision++
    return message
  })

  const app = express()
  app.use('/api/conversations', conversations)
  const httpServer = createServer(app)
  const io = attachChatSockets(httpServer, 'http://localhost:5173')
  app.locals.io = io
  t.after(() => io.close())
  httpServer.listen(0, '127.0.0.1')
  await once(httpServer, 'listening')
  const base = `http://127.0.0.1:${httpServer.address().port}`

  const bundle = await fetch(`${base}/socket.io/socket.io.esm.min.js`)
  assert.equal(bundle.status, 200)
  const { io: connect } = await import(`data:text/javascript;base64,${Buffer.from(await bundle.arrayBuffer()).toString('base64')}`)
  async function client(accessToken, event = 'connect') {
    const socket = connect(base, { auth: { token: accessToken }, transports: ['websocket'], reconnection: false })
    t.after(() => socket.disconnect())
    await once(socket, event, { signal: AbortSignal.timeout(2500) })
    return socket
  }

  await client('invalid-token', 'connect_error')
  assert.equal(presence.mock.callCount(), 0)
  const sender = await client(token(alice))
  const otherTab = await client(token(alice))
  const receiver = await client(token(bob))
  const nonMember = await client(token(outsider))
  const emit = (socket, event, data) => socket.timeout(2500).emitWithAck(event, data)
  const invited = once(receiver, 'conversation:new', { signal: AbortSignal.timeout(2500) })
  const unexpectedInvites = []
  nonMember.on('conversation:new', data => unexpectedInvites.push(data))
  const created = await fetch(`${base}/api/conversations`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token(alice)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ userId: bob }),
  })
  assert.equal(created.status, 201)
  assert.deepEqual((await invited)[0], { id: conversationId })
  assert.deepEqual(await emit(sender, 'conversation:join', { conversationId }),
    { ok: true, presence: { userId: bob, online: true, lastSeen: null } })
  const typing = once(receiver, 'typing:update', { signal: AbortSignal.timeout(2500) })
  assert.equal((await emit(nonMember, 'typing:set', { conversationId, typing: true })).ok, false)
  assert.deepEqual(await emit(sender, 'typing:set', { conversationId, typing: true, text: 'private draft' }), { ok: true })
  assert.deepEqual((await typing)[0], { conversationId, userId: alice, typing: true })
  const stopped = once(receiver, 'typing:update', { signal: AbortSignal.timeout(2500) })
  assert.deepEqual(await emit(sender, 'typing:set', { conversationId, typing: false }), { ok: true })
  assert.equal((await stopped)[0].typing, false)
  assert.deepEqual(unexpectedInvites, [])
  assert.deepEqual(await emit(receiver, 'conversation:join', { conversationId: conversationId.toUpperCase() }),
    { ok: true, presence: { userId: alice, online: true, lastSeen: null } })
  assert.equal((await emit(nonMember, 'conversation:join', { conversationId })).ok, false)
  assert.deepEqual([...io.sockets.sockets.get(nonMember.id).rooms], [nonMember.id, `user:${outsider}`])
  assert.equal((await emit(nonMember, 'message:send', { conversationId, text: 'No access' })).ok, false)
  assert.equal((await emit(sender, 'message:send', { conversationId, text: '  ' })).ok, false)
  assert.equal(save.mock.callCount(), 0)

  const received = once(receiver, 'message:new', { signal: AbortSignal.timeout(2500) })
  const sent = await emit(sender, 'message:send', { conversationId, text: ' Hi ', senderId: outsider })
  const [broadcast] = await received
  assert.deepEqual(sent, { ok: true, message: broadcast })
  assert.equal(broadcast.id, written[0].id)
  assert.equal(broadcast.senderId, alice)
  assert.equal(broadcast.text, 'Hi')

  const stickerBroadcast = once(receiver, 'message:new', { signal: AbortSignal.timeout(2500) })
  assert.equal((await emit(sender, 'message:send', { conversationId, stickerId: 'bad-id' })).ok, false)
  const stickerSent = await emit(sender, 'message:send', { conversationId, stickerId: 'hello' })
  assert.equal(stickerSent.ok, true)
  assert.equal(written.at(-1).stickerId, 'hello')
  assert.equal(stickerSent.message.sticker.id, 'hello')
  assert.deepEqual((await stickerBroadcast)[0], stickerSent.message)

  const httpBroadcast = once(receiver, 'message:new', { signal: AbortSignal.timeout(2500) })
  const response = await fetch(`${base}/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token(alice)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Via HTTP' }),
  })
  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), (await httpBroadcast)[0])

  const updated = once(receiver, 'message:updated', { signal: AbortSignal.timeout(2500) })
  const edit = await fetch(`${base}/api/conversations/${conversationId}/messages/${written[0].id}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${token(alice)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Edited in HTTP' }),
  })
  assert.equal(edit.status, 200)
  assert.deepEqual(await edit.json(), (await updated)[0])

  const aliceWrites = () => presence.mock.calls
    .filter(({ arguments: [filter] }) => filter._id === alice)
    .map(({ arguments: [, update] }) => update.$set)
  const aliceSockets = [...io.sockets.sockets.values()].filter(socket => socket.data.access.sub === alice)
  const firstClosed = once(aliceSockets[0], 'disconnect')
  sender.disconnect()
  await firstClosed
  assert.deepEqual(aliceWrites(), [{ online: true }])

  const lastClosed = once(aliceSockets[1], 'disconnect')
  const friendOffline = once(receiver, 'presence:update', { signal: AbortSignal.timeout(2500) })
  otherTab.disconnect()
  await lastClosed
  const [online, offline] = aliceWrites()
  assert.deepEqual(online, { online: true })
  assert.equal(offline.online, false)
  assert.ok(offline.lastSeen instanceof Date)
  assert.deepEqual((await friendOffline)[0], { userId: alice, online: false, lastSeen: offline.lastSeen.toISOString() })

  const friendOnline = once(receiver, 'presence:update', { signal: AbortSignal.timeout(2500) })
  await client(token(alice))
  assert.deepEqual((await friendOnline)[0], { userId: alice, online: true })

  assert.deepEqual(await emit(receiver, 'conversation:leave', { conversationId }), { ok: true })
  assert.deepEqual([...io.sockets.sockets.get(receiver.id).rooms], [receiver.id, `user:${bob}`])

  await emit(receiver, 'conversation:join', { conversationId })
  const deleted = once(receiver, 'conversation:deleted', { signal: AbortSignal.timeout(2500) })
  const remove = await fetch(`${base}/api/conversations/${conversationId}`, {
    method: 'DELETE', headers: { authorization: `Bearer ${token(bob)}` },
  })
  assert.equal(remove.status, 204)
  assert.deepEqual((await deleted)[0], { id: conversationId })
  assert.deepEqual([...io.sockets.sockets.get(receiver.id).rooms], [receiver.id, `user:${bob}`])
})

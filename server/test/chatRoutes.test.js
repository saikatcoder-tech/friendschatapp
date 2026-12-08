import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import mongoose, { Types } from 'mongoose'
import Conversation from '../src/models/Conversation.js'
import Message from '../src/models/Message.js'
import User from '../src/models/User.js'
import conversations from '../src/routes/conversations.js'
import users from '../src/routes/users.js'

async function startApp(t) {
  const oldSecret = process.env.JWT_SECRET
  const secret = randomBytes(32).toString('hex')
  process.env.JWT_SECRET = secret
  t.after(() => {
    if (oldSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldSecret
  })

  const app = express()
  app.use('/api/users', users)
  app.use('/api/conversations', conversations)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const base = `http://127.0.0.1:${server.address().port}/api`

  return (path, caller, body, method = body ? 'POST' : 'GET') => {
    const headers = {}
    if (caller) headers.authorization = `Bearer ${jwt.sign({}, secret, { subject: caller, expiresIn: '1h' })}`
    if (body) headers['content-type'] = 'application/json'
    return fetch(`${base}${path}`, { headers, method, body: JSON.stringify(body) })
  }
}

test('authenticated search matches normalized values exactly and exposes only public fields', async t => {
  const request = await startApp(t)
  const caller = new Types.ObjectId().toString()
  const friend = new User({
    username: ' Alice ', displayName: 'Alice', phone: '+12025550101', email: 'alice@example.com',
  })
  await friend.validate()

  t.mock.method(User, 'findOne', async (filter, projection) => {
    assert.equal(projection, '_id username displayName avatar')
    return Object.entries(filter).every(([field, value]) => friend[field] === value) ? friend : null
  })

  assert.equal((await request('/users/search?username=alice')).status, 401)
  assert.equal((await request('/users/search?username=alice&phone=%2B12025550101', caller)).status, 400)
  assert.equal((await request('/users/search?username=ali', caller)).status, 404)
  for (const query of ['username=%20ALICE%20', 'phone=%2B1%20(202)%20555-0101']) {
    const response = await request(`/users/search?${query}`, caller)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { id: friend.id, username: 'alice', displayName: 'Alice', avatar: null })
  }
})

test('conversation routes reject self-chat, reuse a pair, and list only the caller’s chats', async t => {
  const request = await startApp(t)
  const [alice, bob, carol] = Array.from({ length: 3 }, () => new Types.ObjectId().toString())
  const records = [new Conversation({ participants: [bob, carol] })]
  await records[0].validate()
  t.mock.method(User, 'exists', async ({ _id }) => [alice, bob, carol].includes(_id))
  t.mock.method(Conversation, 'findOne', async ({ participantKey }) =>
    records.find(record => record.participantKey === participantKey))
  const create = t.mock.method(Conversation, 'create', async data => {
    const record = new Conversation(data)
    await record.validate()
    records.push(record)
    return record
  })
  t.mock.method(Conversation, 'find', async ({ participants }) =>
    records.filter(record => record.participants.some(id => id.equals(participants))))
  t.mock.method(User, 'find', async ({ _id }, projection) => {
    assert.deepEqual(_id.$in, [bob])
    assert.equal(projection, 'username displayName avatar')
    return [{ id: bob, username: 'bob', displayName: 'Bob', avatar: null, phone: '+12025550101' }]
  })

  assert.equal((await request('/conversations')).status, 401)
  assert.equal((await request('/conversations', undefined, { userId: bob })).status, 401)
  assert.equal((await request('/conversations', alice, { userId: alice.toUpperCase() })).status, 400)
  assert.equal((await request('/conversations', alice, { userId: 'bad-id' })).status, 400)
  assert.equal((await request('/conversations', alice, { userId: new Types.ObjectId().toString() })).status, 404)
  assert.equal(create.mock.callCount(), 0)

  const created = await request('/conversations', alice, { userId: bob })
  assert.equal(created.status, 201)
  const chat = await created.json()
  assert.deepEqual(chat, { id: records[1].id, participantIds: [alice, bob] })

  const reused = await request('/conversations', bob, { userId: alice })
  assert.equal(reused.status, 200)
  assert.deepEqual(await reused.json(), chat)
  assert.equal(create.mock.callCount(), 1)

  const list = await request('/conversations', alice)
  assert.equal(list.status, 200)
  assert.deepEqual(await list.json(), [{ ...chat, friend: { id: bob, username: 'bob', displayName: 'Bob', avatar: null } }])

  const existing = records.pop()
  create.mock.mockImplementationOnce(async () => {
    records.push(existing)
    throw Object.assign(new Error('Duplicate key'), { code: 11000, keyPattern: { participantKey: 1 } })
  })
  const raced = await request('/conversations', alice, { userId: bob })
  assert.equal(raced.status, 200)
  assert.deepEqual(await raced.json(), chat)
})

test('message history and sends require conversation membership', async t => {
  const request = await startApp(t)
  const [alice, bob, outsider, conversationId] = Array.from({ length: 4 }, () => new Types.ObjectId().toString())
  const path = `/conversations/${conversationId}/messages`
  t.mock.method(Conversation, 'exists', async ({ _id, participants }) =>
    _id === conversationId && [alice, bob].includes(participants))
  const session = {}
  t.mock.method(mongoose.connection, 'transaction', async work => work(session))
  t.mock.method(Conversation, 'updateOne', async ({ _id, participants }, _update, options) => {
    assert.equal(options.session, session)
    return { matchedCount: _id === conversationId && [alice, bob].includes(participants) ? 1 : 0 }
  })

  const messages = [0, 1, 2].map(index => new Message({
    conversation: conversationId,
    sender: bob,
    text: `Message ${index}`,
    createdAt: new Date(index * 1000),
  }))
  const find = t.mock.method(Message, 'find', filter => {
    assert.deepEqual(filter, { conversation: conversationId })
    return {
      sort(order) {
        assert.deepEqual(order, { createdAt: -1, _id: -1 })
        return { limit: count => [...messages].reverse().slice(0, count) }
      },
    }
  })
  const create = t.mock.method(Message, 'create', async ([data], options) => {
    assert.equal(options.session, session)
    const message = new Message(data)
    await message.validate()
    messages.push(message)
    return [message]
  })

  assert.equal((await request(path)).status, 401)
  assert.equal((await request(path, undefined, { text: 'Hi' })).status, 401)
  assert.equal((await request(path, outsider)).status, 404)
  assert.equal((await request(path, outsider, { text: 'Hi' })).status, 404)
  assert.equal((await request('/conversations/invalid/messages', alice)).status, 400)
  assert.equal((await request(`${path}?limit=101`, alice)).status, 400)
  for (const text of ['   ', 12, 'x'.repeat(2001)]) {
    assert.equal((await request(path, alice, { text })).status, 400)
  }
  assert.equal((await request(path, alice, { text: 'Hi', stickerId: 'hello' })).status, 400)
  assert.equal(find.mock.callCount(), 0)
  assert.equal(create.mock.callCount(), 0)

  const history = await request(`${path}?limit=2`, alice)
  assert.equal(history.status, 200)
  assert.deepEqual((await history.json()).map(message => message.id), messages.slice(1).map(message => message.id))

  const sent = await request(path, alice, { text: ' Hello! 👋 ', senderId: bob })
  assert.equal(sent.status, 201)
  const saved = messages.at(-1)
  const response = {
    id: saved.id, conversationId, senderId: alice, text: 'Hello! 👋', createdAt: saved.createdAt.toISOString(),
  }
  assert.deepEqual(await sent.json(), response)
  const latest = await request(`${path}?limit=1`, bob)
  assert.equal(latest.status, 200)
  assert.deepEqual(await latest.json(), [response])

  const catalog = await (await request('/conversations/stickers', alice)).json()
  const sticker = catalog.find(item => item.id === 'hello')
  const stickerSent = await request(path, alice, { stickerId: sticker.id })
  assert.equal(stickerSent.status, 201)
  const savedSticker = await stickerSent.json()
  assert.deepEqual(savedSticker.sticker, sticker)
  assert.equal(messages.at(-1).stickerId, sticker.id)
  assert.deepEqual(await (await request(`${path}?limit=1`, bob)).json(), [savedSticker])

  const image = `data:image/jpeg;base64,${Buffer.from([255, 216, 255, 0, 255, 217]).toString('base64')}`
  assert.equal((await request(path, alice, { image: 'data:image/jpeg;base64,aGVsbG8=' })).status, 400)
  const photoSent = await request(path, alice, { image })
  assert.equal(photoSent.status, 201)
  assert.equal(messages.at(-1).image, image)
  assert.equal((await photoSent.json()).image, image)
})

test('only the author can edit or tombstone a message; either member can delete the whole thread', async t => {
  const request = await startApp(t)
  const [alice, bob, outsider, conversationId, messageId] = Array.from({ length: 5 }, () => new Types.ObjectId().toString())
  const chat = new Conversation({ _id: conversationId, participants: [alice, bob] })
  const message = new Message({ _id: messageId, conversation: conversationId, sender: alice, text: 'Before' })
  let removed = false
  const member = ({ _id, participants }) => !removed && _id === conversationId && [alice, bob].includes(participants)
  t.mock.method(Conversation, 'exists', async filter => member(filter))
  t.mock.method(Message, 'findOneAndUpdate', async (filter, update) => {
    if (filter._id !== messageId || filter.conversation !== conversationId ||
      filter.sender !== alice || message.deletedAt || (filter.text && !message.text)) return null
    message.set(update.$set)
    for (const field of Object.keys(update.$unset ?? {})) message.set(field, undefined)
    message.revision += update.$inc.revision
    return message
  })
  const session = {}
  t.mock.method(mongoose.connection, 'transaction', async work => work(session))
  t.mock.method(Conversation, 'findOneAndDelete', async (filter, options) => {
    assert.equal(options.session, session)
    if (!member(filter)) return null
    removed = true
    return chat
  })
  const purge = t.mock.method(Message, 'deleteMany', async (filter, options) => {
    assert.deepEqual(filter, { conversation: conversationId })
    assert.equal(options.session, session)
  })

  const thread = `/conversations/${conversationId}`
  const path = `${thread}/messages/${messageId}`
  assert.equal((await request(path, bob, { text: 'No' }, 'PATCH')).status, 404)
  assert.equal((await request(path, outsider, undefined, 'DELETE')).status, 404)
  const edited = await (await request(path, alice, { text: 'After' }, 'PATCH')).json()
  assert.equal(edited.text, 'After')
  assert.equal(edited.revision, 1)
  assert.ok(edited.editedAt)
  const deleted = await (await request(path, alice, undefined, 'DELETE')).json()
  assert.ok(deleted.deletedAt)
  assert.equal(deleted.revision, 2)
  assert.equal(Object.hasOwn(deleted, 'text'), false)
  assert.equal(message.text, undefined)
  assert.equal((await request(path, alice, { text: 'Restore' }, 'PATCH')).status, 404)
  assert.equal((await request(thread, outsider, undefined, 'DELETE')).status, 404)
  assert.equal(purge.mock.callCount(), 0)
  assert.equal((await request(thread, bob, undefined, 'DELETE')).status, 204)
  assert.equal(purge.mock.callCount(), 1)
  assert.equal((await request(`${thread}/messages`, alice)).status, 404)
})

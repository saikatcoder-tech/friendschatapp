import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Types } from 'mongoose'
import Conversation from '../src/models/Conversation.js'
import Message from '../src/models/Message.js'
import User from '../src/models/User.js'

test('users normalize email addresses and reject malformed ones', async () => {
  const user = new User({ displayName: ' Alice ', email: ' ALICE@example.com ' })
  await user.validate()
  assert.equal(user.displayName, 'Alice')
  assert.equal(user.email, 'alice@example.com')

  user.email = 'not-an-email'
  await assert.rejects(user.validate(), /Enter a valid email address/)
})

test('conversations require exactly two distinct user IDs and derive the same key in either order', async () => {
  const first = new Types.ObjectId()
  const second = new Types.ObjectId()
  const forward = new Conversation({ participants: [first, second] })
  const reversed = new Conversation({ participants: [second, first], participantKey: 'manual-key' })
  await forward.validate()
  await reversed.validate()
  assert.ok(forward.participantKey)
  assert.equal(reversed.participantKey, forward.participantKey)

  for (const participants of [[first], [first, first], [first, null], [first, second, new Types.ObjectId()]]) {
    await assert.rejects(new Conversation({ participants }).validate(), /exactly two distinct users/)
  }
})

test('messages require references and nonblank text and get a creation time by default', async () => {
  const message = new Message({ conversation: new Types.ObjectId(), sender: new Types.ObjectId(), text: ' Hello ' })
  await message.validate()
  assert.equal(message.text, 'Hello')
  assert.ok(message.createdAt instanceof Date)

  const incomplete = new Message({ text: '   ' })
  await assert.rejects(incomplete.validate(), error =>
    ['conversation', 'sender', 'text'].every(path => error.errors?.[path]?.kind === 'required'),
  )
})

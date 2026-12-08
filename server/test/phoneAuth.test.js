import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import requireAuth from '../src/middleware/requireAuth.js'
import User from '../src/models/User.js'
import phoneAuth from '../src/routes/phoneAuth.js'
import profile from '../src/routes/profile.js'

test('Twilio approval is required for signup and login', async t => {
  const config = {
    JWT_SECRET: randomBytes(32).toString('hex'),
    TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    TWILIO_AUTH_TOKEN: randomBytes(16).toString('hex'),
    TWILIO_VERIFY_SERVICE_SID: `VA${'a'.repeat(32)}`,
  }
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }

  const realFetch = globalThis.fetch
  const pending = new Map()
  const provider = t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    assert.equal(headers.Authorization,
      `Basic ${Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64')}`)
    assert.ok(url.startsWith(`https://verify.twilio.com/v2/Services/${config.TWILIO_VERIFY_SERVICE_SID}/`))
    if (url.endsWith('/Verifications')) {
      assert.equal(body.get('Channel'), 'sms')
      const sid = `VE${randomBytes(16).toString('hex')}`
      pending.set(sid, body.get('To'))
      return Response.json({ status: 'pending', sid })
    }
    const sid = body.get('VerificationSid')
    const to = pending.get(sid)
    if (!to) return new Response(null, { status: 404 })
    if (body.get('Code') !== '482617') return Response.json({ status: 'pending', sid, to })
    pending.delete(sid)
    return Response.json({ status: 'approved', sid, to })
  })

  const users = new Map()
  const create = t.mock.method(User, 'create', async data => {
    const user = new User(data)
    await user.validate()
    users.set(user.phone, user)
    return user
  })
  t.mock.method(User, 'findOne', async ({ phone }) => users.get(phone))
  t.mock.method(User, 'findById', async id => [...users.values()].find(user => user.id === id))
  const update = t.mock.method(User, 'findByIdAndUpdate', async (id, { $set }) => {
    const user = [...users.values()].find(user => user.id === id)
    user.set($set)
    await user.validate()
    return user
  })

  const app = express()
  app.use('/api/auth', phoneAuth)
  app.use('/api/profile', profile)
  app.get('/protected', requireAuth, (req, res) => res.json({ userId: req.userId }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  const base = `http://127.0.0.1:${server.address().port}`
  const post = (path, body) => realFetch(`${base}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const protectedRoute = token => realFetch(`${base}/protected`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const phone = '+12025550100'

  assert.equal((await post('verify-otp', { phone, otp: '123456' })).status, 400)
  assert.equal((await post('request-otp', { mode: 'signup', phone, username: 'no spaces' })).status, 400)
  assert.equal(provider.mock.callCount(), 0)

  async function requestCode(mode, number, username) {
    const result = await post('request-otp', { mode, phone: number, username })
    assert.equal(result.status, 200)
    return (await result.json()).challenge
  }
  const challenge = await requestCode('signup', '+1 (202) 555-0100', ' Alice ')
  assert.deepEqual([...pending.values()], [phone])
  assert.equal((await protectedRoute(challenge)).status, 401)
  assert.equal((await post('verify-otp', { challenge, otp: '123456' })).status, 401)
  assert.equal(create.mock.callCount(), 0)

  const signup = await post('verify-otp', { challenge, otp: '482617', username: 'override' })
  assert.equal(signup.status, 200)
  const user = users.get(phone)
  assert.equal(user.username, 'alice')
  const { token } = await signup.json()
  const { exp, iat } = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] })
  assert.equal(exp - iat, 14 * 24 * 60 * 60)
  assert.deepEqual(await (await protectedRoute(token)).json(), { userId: user.id })
  assert.equal((await post('verify-otp', { challenge, otp: '482617' })).status, 401)

  const login = await requestCode('login', phone)
  const signedIn = await post('verify-otp', { challenge: login, otp: '482617' })
  assert.equal(signedIn.status, 200)
  const { token: loginToken } = await signedIn.json()
  const loginClaims = jwt.verify(loginToken, config.JWT_SECRET, { algorithms: ['HS256'] })
  assert.equal(loginClaims.exp - loginClaims.iat, 14 * 24 * 60 * 60)
  assert.deepEqual(await (await protectedRoute(loginToken)).json(), { userId: user.id })
  const unknown = await requestCode('login', '+12025550101')
  assert.equal((await post('verify-otp', { challenge: unknown, otp: '482617' })).status, 404)
  assert.equal(create.mock.callCount(), 1)

  await requestCode('login', phone)
  assert.equal((await post('request-otp', { mode: 'login', phone })).status, 429)

  const authenticated = (path, body, method = 'POST') => realFetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  const avatar = 'data:image/png;base64,aGVsbG8='
  assert.equal((await authenticated('/profile', { username: 'alice_new', avatar: 'data:image/svg+xml;base64,AAAA' }, 'PATCH')).status, 400)
  const changed = await authenticated('/profile', { username: 'alice_new', avatar, phone: '+12025550103' }, 'PATCH')
  assert.equal(changed.status, 200)
  assert.deepEqual(await changed.json(), { id: user.id, username: 'alice_new', phone, avatar })
  const newPhone = '+12025550102'
  assert.equal((await post('phone/request-otp', { phone: newPhone })).status, 401)
  const started = await authenticated('/auth/phone/request-otp', { phone: newPhone })
  assert.equal(started.status, 200)
  const { challenge: change } = await started.json()
  assert.equal((await post('verify-otp', { challenge: change, otp: '482617' })).status, 422)
  assert.equal((await authenticated('/auth/phone/verify-otp', { challenge: change, otp: '123456' })).status, 422)
  assert.equal(update.mock.callCount(), 1)
  const verified = await authenticated('/auth/phone/verify-otp', { challenge: change, otp: '482617' })
  assert.equal(verified.status, 200)
  assert.deepEqual(await verified.json(), { id: user.id, username: 'alice_new', phone: newPhone, avatar })
})

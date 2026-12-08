import express from 'express'
import jwt from 'jsonwebtoken'
import { getJwtSecret } from '../auth/jwtSecret.js'
import { checkCode, sendCode, VerifyUnavailable } from '../auth/twilioVerify.js'
import requireAuth from '../middleware/requireAuth.js'
import User from '../models/User.js'
import { normalizePhone } from '../phone.js'
import { normalizeUsername } from '../username.js'
import { ownProfile } from './profile.js'

const router = express.Router()
const audience = 'friend-chat-sms-challenge'
const counts = new Map()
let resetAt = 0

function allowAttempt(key, max) {
  const now = Date.now()
  if (now >= resetAt) {
    counts.clear()
    resetAt = now + 10 * 60_000
  }
  const count = counts.get(key) ?? 0
  if (count >= max) return false
  counts.set(key, count + 1)
  return true
}

router.use(express.json({ limit: '4kb' }), (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

async function requestOtp(req, res) {
  const { username: input } = req.body ?? {}
  const mode = req.userId ? 'change-phone' : req.body?.mode
  const phone = normalizePhone(req.body?.phone)
  const username = mode === 'signup' ? normalizeUsername(input) : undefined
  if (!phone || (!req.userId && !['signup', 'login'].includes(mode)) || (mode === 'signup' && !username)) {
    return res.status(400).json({ error: 'Enter an international phone number and, for signup, a valid username.' })
  }
  if (!allowAttempt('send:all', 100) || !allowAttempt(`send:ip:${req.ip}`, 10) || !allowAttempt(`send:phone:${phone}`, 3)) {
    return res.status(429).json({ error: 'Too many code requests. Try again in a few minutes.' })
  }

  const secret = getJwtSecret()
  const verification = await sendCode(phone)
  if (verification.status !== 'pending' || !/^VE[0-9a-f]{32}$/i.test(verification.sid)) {
    throw new VerifyUnavailable('Could not start SMS verification.')
  }
  // No subject claim: this token binds the signup details but cannot authenticate API requests.
  const challenge = jwt.sign({ phone, username, mode, ownerId: req.userId, sid: verification.sid }, secret, {
    algorithm: 'HS256', audience, expiresIn: '10m',
  })
  res.json({ challenge })
}

async function verifyOtp(req, res) {
  const { challenge, otp } = req.body ?? {}
  if (typeof challenge !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ error: 'Request a code and enter the six digits sent to your phone.' })
  }

  const secret = getJwtSecret()
  let claims
  try {
    claims = jwt.verify(challenge, secret, { algorithms: ['HS256'], audience })
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) throw error
    return res.status(req.userId ? 422 : 401).json({ error: 'Invalid or expired request. Ask for a new code.' })
  }
  if (req.userId ? claims.mode !== 'change-phone' || claims.ownerId !== req.userId : !['signup', 'login'].includes(claims.mode)) {
    return res.status(422).json({ error: 'Request a new code for this action.' })
  }
  if (!allowAttempt('check:all', 500) || !allowAttempt(`check:ip:${req.ip}`, 30) || !allowAttempt(`check:sid:${claims.sid}`, 5)) {
    return res.status(429).json({ error: 'Too many attempts. Wait and request a new code.' })
  }
  if (!await checkCode(claims.sid, claims.phone, otp)) {
    return res.status(req.userId ? 422 : 401).json({ error: 'Incorrect or expired code.' })
  }

  if (req.userId) {
    try {
      const user = await User.findByIdAndUpdate(req.userId, { $set: { phone: claims.phone } }, {
        returnDocument: 'after', runValidators: true,
      })
      if (!user) return res.status(404).json({ error: 'Account not found.' })
      return res.json(ownProfile(user))
    } catch (error) {
      if (error.code !== 11000 || error.keyPattern?.phone !== 1) throw error
      return res.status(409).json({ error: 'That number is already in use.' })
    }
  }

  let user
  if (claims.mode === 'signup') {
    try {
      user = await User.create({ phone: claims.phone, username: claims.username, displayName: claims.username })
    } catch (error) {
      if (error.code !== 11000) throw error
      return res.status(409).json({ error: 'That phone or username is already registered. Log in or choose another username.' })
    }
  } else {
    user = await User.findOne({ phone: claims.phone })
    if (!user) return res.status(404).json({ error: 'No account for this phone. Sign up first.' })
  }

  const token = jwt.sign({}, secret, { algorithm: 'HS256', subject: user.id, expiresIn: '14d' })
  res.json({ token })
}

router.post('/request-otp', requestOtp)
router.post('/verify-otp', verifyOtp)
router.post('/phone/request-otp', requireAuth, requestOtp)
router.post('/phone/verify-otp', requireAuth, verifyOtp)

router.use((error, _req, res, next) => {
  if (!(error instanceof VerifyUnavailable)) return next(error)
  res.status(503).json({ error: error.message })
})

export default router

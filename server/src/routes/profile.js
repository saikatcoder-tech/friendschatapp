import express from 'express'
import requireAuth from '../middleware/requireAuth.js'
import User from '../models/User.js'
import { normalizeUsername } from '../username.js'

const router = express.Router()
router.use(requireAuth, (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

export function ownProfile(user) {
  return { id: user.id, username: user.username ?? null, phone: user.phone ?? null, avatar: user.avatar ?? null }
}

router.get('/', async (req, res) => {
  const user = await User.findById(req.userId, 'username phone avatar')
  if (!user) return res.status(404).json({ error: 'Account not found.' })
  res.json(ownProfile(user))
})

router.patch('/', express.json({ limit: '140kb' }), async (req, res) => {
  const { username: input, avatar } = req.body ?? {}
  const username = normalizeUsername(input)
  if (!username) return res.status(400).json({ error: 'Use 3 to 30 letters, numbers, or underscores for your username.' })
  if (avatar !== null && (typeof avatar !== 'string' || avatar.length > 131_100 ||
    !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar))) {
    return res.status(400).json({ error: 'Choose a PNG, JPEG, or WebP photo up to 96 KB.' })
  }

  try {
    const user = await User.findByIdAndUpdate(req.userId, {
      $set: { username, displayName: username, avatar },
    }, { returnDocument: 'after', runValidators: true })
    if (!user) return res.status(404).json({ error: 'Account not found.' })
    res.json(ownProfile(user))
  } catch (error) {
    if (error.code !== 11000 || error.keyPattern?.username !== 1) throw error
    res.status(409).json({ error: 'That username is already taken.' })
  }
})

export default router

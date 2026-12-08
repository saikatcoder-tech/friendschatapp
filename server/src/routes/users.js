import express from 'express'
import requireAuth from '../middleware/requireAuth.js'
import User from '../models/User.js'
import { normalizePhone } from '../phone.js'
import { normalizeUsername } from '../username.js'

const router = express.Router()

router.get('/search', requireAuth, async (req, res) => {
  const { username, phone } = req.query
  if ((username === undefined) === (phone === undefined)) {
    return res.status(400).json({ error: 'Specify exactly one of username or phone.' })
  }

  const field = username === undefined ? 'phone' : 'username'
  const value = field === 'phone' ? normalizePhone(phone) : normalizeUsername(username)
  if (!value) return res.status(400).json({ error: `Invalid ${field}.` })

  const user = await User.findOne({ [field]: value }, '_id username displayName avatar')
  if (!user) return res.status(404).json({ error: 'User not found.' })

  res.set('Cache-Control', 'no-store').json({
    id: user.id,
    username: user.username ?? null,
    displayName: user.displayName,
    avatar: user.avatar ?? null,
  })
})

export default router

import jwt from 'jsonwebtoken'
import verifyAccessToken from '../auth/verifyAccessToken.js'

export default function requireAuth(req, res, next) {
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1]
  if (!token) return res.status(401).json({ error: 'A Bearer token is required.' })

  try {
    req.userId = verifyAccessToken(token).sub
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) return next(error)
    return res.status(401).json({ error: 'Invalid or expired token.' })
  }

  next()
}

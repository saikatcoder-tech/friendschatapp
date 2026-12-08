import jwt from 'jsonwebtoken'
import { getJwtSecret } from './jwtSecret.js'

export default function verifyAccessToken(token) {
  const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] })
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.exp !== 'number' ||
    typeof payload.sub !== 'string' ||
    !/^[0-9a-f]{24}$/.test(payload.sub)
  ) {
    throw new jwt.JsonWebTokenError('Invalid token claims.')
  }
  return payload
}

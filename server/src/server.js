import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import express from 'express'
import mongoose from 'mongoose'
import { createServer } from 'node:http'
import { getJwtSecret } from './auth/jwtSecret.js'
import attachChatSockets from './chatSockets.js'
import Conversation from './models/Conversation.js'
import Message from './models/Message.js'
import User from './models/User.js'
import conversations from './routes/conversations.js'
import phoneAuth from './routes/phoneAuth.js'
import profile from './routes/profile.js'
import users from './routes/users.js'

dotenv.config({ quiet: true })

const app = express()

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.use('/api/auth', phoneAuth)
app.use('/api/profile', profile)
app.use('/api/users', users)
app.use('/api/conversations', conversations)

const clientDist = fileURLToPath(new URL('../../client/dist/', import.meta.url))
app.use(express.static(clientDist))

async function start() {
  const mongoUri = process.env.MONGO_URI?.trim()
  const port = Number(process.env.PORT ?? '3000')

  if (!mongoUri) {
    throw new Error('MONGO_URI is required. Set it in .env or your environment.')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.')
  }

  getJwtSecret()

  await mongoose.connect(mongoUri)
  console.log('Connected to MongoDB.')

  await Promise.all([User.init(), Conversation.init(), Message.init()])
  await User.updateMany({ online: true }, { $set: { online: false } })

  const httpServer = createServer(app)
  app.locals.io = attachChatSockets(httpServer, process.env.CLIENT_ORIGIN ?? 'http://localhost:5173')
  httpServer.once('error', error => {
    console.error(`Could not listen on port ${port}:`, error.message)
    process.exit(1)
  })
  httpServer.listen(port, () => {
    console.log(`Server listening on port ${port}.`)
  })
}

start().catch((error) => {
  console.error('Server startup failed:', error.message)
  process.exit(1)
})

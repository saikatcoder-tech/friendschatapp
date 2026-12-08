import mongoose from 'mongoose'
import { internationalPhonePattern } from '../phone.js'
import { usernamePattern } from '../username.js'

const userSchema = new mongoose.Schema({
  displayName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80,
  },
  username: {
    type: String,
    trim: true,
    lowercase: true,
    minlength: 3,
    match: [usernamePattern, 'Use 3 to 30 letters, numbers, or underscores.'],
  },
  email: {
    type: String,
    required() {
      return !this.phone
    },
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.'],
  },
  phone: {
    type: String,
    match: [internationalPhonePattern, 'Enter an international phone number.'],
  },
  avatar: { type: String, default: null },
  online: { type: Boolean, default: false },
  lastSeen: { type: Date, default: null },
})

userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } })
userSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } })
userSchema.index({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: 'string' } } })

export default mongoose.model('User', userSchema)

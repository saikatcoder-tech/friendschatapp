import mongoose from 'mongoose'
import { stickerById } from '../stickers.js'
import { isMessageImage } from '../messageImage.js'

export const MAX_MESSAGE_LENGTH = 2000

const messageSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  text: {
    type: String,
    required() { return !this.stickerId && !this.image && !this.deletedAt },
    trim: true,
    maxlength: MAX_MESSAGE_LENGTH,
  },
  stickerId: {
    type: String,
    enum: [...stickerById.keys()],
    validate: {
      validator(value) { return !value || (!this.text && !this.image) },
      message: 'Choose text, a sticker, or a photo.',
    },
  },
  image: {
    type: String,
    validate: {
      validator(value) { return isMessageImage(value) && !this.text && !this.stickerId },
      message: 'Choose one valid JPEG photo.',
    },
  },
  editedAt: Date,
  deletedAt: Date,
  revision: { type: Number, default: 0 },
  createdAt: {
    type: Date,
    required: true,
    default: Date.now,
    immutable: true,
  },
})

messageSchema.index({ conversation: 1, createdAt: -1, _id: -1 })

export default mongoose.model('Message', messageSchema)

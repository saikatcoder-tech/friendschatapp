import mongoose from 'mongoose'

export function getParticipantKey(first, second) {
  return [first.toString(), second.toString()].sort().join(':')
}

const conversationSchema = new mongoose.Schema({
  participants: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    required: true,
    validate: {
      validator(ids) {
        return ids.length === 2 && ids[0] != null && ids[1] != null && !ids[0].equals(ids[1])
      },
      message: 'A conversation must have exactly two distinct users.',
    },
  },
  participantKey: {
    type: String,
    required: true,
    unique: true,
  },
  lastMessageAt: Date,
})

conversationSchema.pre('validate', function () {
  const [first, second] = this.participants ?? []
  if (first && second) {
    this.participantKey = getParticipantKey(first, second)
  }
})

conversationSchema.index({ participants: 1 })

export default mongoose.model('Conversation', conversationSchema)

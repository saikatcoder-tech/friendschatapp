import { useState } from 'react'
import Avatar from './Avatar.jsx'

const savedPhotoLimit = 96 * 1024
const uploadLimit = 20 * 1024 * 1024

async function preparePhoto(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > uploadLimit) {
    throw new Error('Choose a PNG, JPEG, or WebP photo up to 20 MB.')
  }

  let photo = file
  if (file.size > savedPhotoLimit) {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new Error('Could not open this photo. Try a different image.')
    })
    try {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) throw new Error('Your browser could not resize this photo.')

      for (const size of [512, 384, 256]) {
        const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
        if (photo && photo.size <= savedPhotoLimit) break
      }
      if (!photo || photo.size > savedPhotoLimit) throw new Error('Could not resize this photo. Try a different image.')
    } finally {
      bitmap.close()
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Could not read this photo.'))
    reader.readAsDataURL(photo)
  })
}

export default function ProfileSettings({ profile, request, onUpdate, onSignOut }) {
  const [username, setUsername] = useState(profile.username ?? '')
  const [avatar, setAvatar] = useState(profile.avatar)
  const [phone, setPhone] = useState(profile.phone ?? '')
  const [challenge, setChallenge] = useState('')
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function run(action) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  function upload(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    void run(async () => {
      setAvatar(await preparePhoto(file))
    })
  }

  function save(event) {
    event.preventDefault()
    void run(async () => {
      const updated = await request('/profile', { method: 'PATCH', body: { username, avatar } })
      onUpdate(updated)
      setUsername(updated.username)
      setNotice('Profile saved.')
    })
  }

  function updatePhone(event) {
    event.preventDefault()
    void run(async () => {
      if (!challenge) {
        const result = await request('/auth/phone/request-otp', { body: { phone } })
        setChallenge(result.challenge)
        setNotice('Code sent to your new number.')
      } else {
        const updated = await request('/auth/phone/verify-otp', { body: { challenge, otp } })
        onUpdate(updated)
        setPhone(updated.phone)
        setChallenge('')
        setOtp('')
        setNotice('Phone number updated.')
      }
    })
  }

  return (
    <div className="settings stack">
      <form className="stack" onSubmit={save}>
        <div className="identity"><Avatar name={username} image={avatar} /><div><strong>Profile photo</strong>
          <p className="muted">PNG, JPEG, or WebP · up to 20 MB. Large photos are resized automatically.</p></div></div>
        <input aria-label="Choose profile photo" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={upload} />
        {avatar && <button type="button" className="text-button" disabled={busy} onClick={() => setAvatar(null)}>Remove photo</button>}
        <label>Username <input required pattern="[A-Za-z0-9_]{3,30}" maxLength={30} value={username}
          onChange={event => setUsername(event.target.value)} /></label>
        <button disabled={busy}>Save profile</button>
      </form>
      <form className="stack phone-settings" onSubmit={updatePhone}>
        <label>Phone number <input type="tel" required value={phone} disabled={!!challenge || busy}
          onChange={event => setPhone(event.target.value)} /></label>
        {challenge && <label>SMS code <input required inputMode="numeric" autoComplete="one-time-code"
          maxLength={6} pattern="[0-9]{6}" value={otp} onChange={event => setOtp(event.target.value)} /></label>}
        <button className="secondary" disabled={busy || phone.trim() === (profile.phone ?? '')}>
          {challenge ? 'Verify and update number' : 'Send code to new number'}
        </button>
        {challenge && <button type="button" className="text-button" disabled={busy} onClick={() => {
          setChallenge('')
          setOtp('')
          setError('')
          setNotice('')
        }}>Start over</button>}
      </form>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button type="button" className="text-button sign-out" onClick={onSignOut}>Sign out</button>
    </div>
  )
}

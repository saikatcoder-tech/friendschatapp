import { useState } from 'react'
import { apiRequest } from '../api.js'

export default function PhoneSignIn({ onSignIn, notice }) {
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [challenge, setChallenge] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setError('')
    setPending(true)
    try {
      if (challenge) {
        const { token } = await apiRequest('/auth/verify-otp', { body: { challenge, otp } })
        onSignIn(token)
      } else {
        const result = await apiRequest('/auth/request-otp', {
          body: { mode, phone, ...(mode === 'signup' ? { username } : {}) },
        })
        setChallenge(result.challenge)
      }
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  function resetCode() {
    setChallenge('')
    setOtp('')
    setError('')
  }

  return (
    <main className="sign-in">
      <section className="sign-in-card">
        <p className="eyebrow">DIRECT MESSAGES</p>
        <h1>Friend Chat</h1>
        <p className="muted">{mode === 'signup' ? 'Create an account to start chatting.' : 'Log in to your account.'}</p>
        <div className="composer-controls auth-modes" aria-label="Account options" role="group">
          {['login', 'signup'].map(option => (
            <button key={option} type="button" className={mode === option ? '' : 'secondary'}
              aria-pressed={mode === option} disabled={pending} onClick={() => {
                if (option !== mode) {
                  setMode(option)
                  resetCode()
                }
              }}>{option === 'login' ? 'Log in' : 'Sign up'}</button>
          ))}
        </div>
        <form onSubmit={submit} className="stack">
          {challenge ? (
            <>
              <p role="status">Code sent to {phone}.</p>
              <label>SMS code
                <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
                  maxLength={6} value={otp} onChange={event => setOtp(event.target.value)} required />
              </label>
            </>
          ) : (
            <>
              {mode === 'signup' && <label>Username
                <input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)}
                  pattern="[A-Za-z0-9_]{3,30}" title="3 to 30 letters, numbers, or underscores" maxLength={30} required />
              </label>}
              <label>Phone number (include country code)
                <input type="tel" autoComplete="tel" placeholder="+91 ..."
                  value={phone} onChange={event => setPhone(event.target.value)} required />
              </label>
            </>
          )}
          {notice && <p role="status" className="muted">{notice}</p>}
          {error && <p role="alert">{error}</p>}
          <button disabled={pending}>{pending
            ? (challenge ? 'Checking code...' : 'Sending code...')
            : (challenge ? 'Verify and continue' : 'Send code')}</button>
          {challenge && <button type="button" className="text-button" disabled={pending} onClick={resetCode}>
            Start over or request a new code
          </button>}
        </form>
      </section>
    </main>
  )
}

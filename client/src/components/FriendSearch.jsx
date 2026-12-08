import { useState } from 'react'

export default function FriendSearch({ request, userId, onOpen }) {
  const [field, setField] = useState('username')
  const [value, setValue] = useState('')
  const [friend, setFriend] = useState(null)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')

  async function search(event) {
    event.preventDefault()
    setPending('search')
    setError('')
    setFriend(null)
    try {
      setFriend(await request(`/users/search?${new URLSearchParams({ [field]: value.trim() })}`))
    } catch (error) {
      setError(error.message)
    } finally {
      setPending('')
    }
  }

  async function open() {
    setPending('open')
    setError('')
    try {
      await onOpen(friend)
    } catch (error) {
      setError(error.message)
    } finally {
      setPending('')
    }
  }

  return (
    <section aria-label="Find a friend">
      <form onSubmit={search} className="stack">
        <label>Search by
          <select value={field} disabled={!!pending} onChange={event => {
            setField(event.target.value)
            setValue('')
            setFriend(null)
            setError('')
          }}>
            <option value="username">Username</option>
            <option value="phone">Phone number</option>
          </select>
        </label>
        <label>{field === 'phone' ? 'Phone with country code' : 'Exact username'}
          <input type={field === 'phone' ? 'tel' : 'text'} value={value} required disabled={!!pending}
            onChange={event => {
              setValue(event.target.value)
              setFriend(null)
              setError('')
            }} />
        </label>
        <button disabled={!!pending || !value.trim()}>{pending === 'search' ? 'Searching…' : 'Search'}</button>
      </form>
      {error && <p role="alert" className="search-result">{error}</p>}
      {friend && <div className="search-result">
        <strong>{friend.displayName}</strong>
        {friend.username && <span className="muted">@{friend.username}</span>}
        {friend.id === userId ? <p className="muted">This is your account.</p> : (
          <button className="secondary" onClick={open} disabled={!!pending}>
            {pending === 'open' ? 'Opening…' : 'Open chat'}
          </button>
        )}
      </div>}
    </section>
  )
}

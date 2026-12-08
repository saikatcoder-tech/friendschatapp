import { useCallback, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { apiRequest } from './api.js'
import Avatar from './components/Avatar.jsx'
import ChatDialog from './components/ChatDialog.jsx'
import ChatWindow from './components/ChatWindow.jsx'
import ConversationList from './components/ConversationList.jsx'
import FriendSearch from './components/FriendSearch.jsx'
import PhoneSignIn from './components/PhoneSignIn.jsx'
import ProfileSettings from './components/ProfileSettings.jsx'
import './App.css'

const tokenKey = 'friend-chat-token'

function readSession(token) {
  if (!token) return null
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof claims.sub === 'string' && typeof claims.exp === 'number' && claims.exp * 1000 > Date.now()) {
      return { token, userId: claims.sub, expiresAt: claims.exp * 1000 }
    }
  } catch {
    // An unreadable token cannot restore a session.
  }
  return null
}

function ChatWorkspace({ session, onSignOut, onExpire }) {
  const { token, userId } = session
  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [profile, setProfile] = useState(null)
  const [profileError, setProfileError] = useState('')
  const [profileAttempt, setProfileAttempt] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [listStatus, setListStatus] = useState({ loading: true })
  const [listAttempt, setListAttempt] = useState(0)
  const [typingChats, setTypingChats] = useState({})
  const removedChats = useRef(new Set())
  const [socket] = useState(() => io({ autoConnect: false, auth: { token } }))

  const request = useCallback(async (path, options) => {
    try {
      return await apiRequest(path, { ...options, token })
    } catch (error) {
      if (error.status === 401) onExpire(token)
      throw error
    }
  }, [token, onExpire])

  const removeChat = useCallback(id => {
    removedChats.current.add(id)
    setConversations(current => current.filter(chat => chat.id !== id))
    setSelectedId(current => current === id ? null : current)
  }, [])

  useEffect(() => {
    const typingTimers = new Map()
    const refreshChats = () => setListAttempt(attempt => attempt + 1)
    const chatDeleted = ({ id }) => removeChat(id)

    function clearTyping() {
      for (const timer of typingTimers.values()) clearTimeout(timer)
      typingTimers.clear()
      setTypingChats({})
    }

    function receiveTyping({ conversationId, typing }) {
      clearTimeout(typingTimers.get(conversationId))
      function stop() {
        typingTimers.delete(conversationId)
        setTypingChats(current => {
          const next = { ...current }
          delete next[conversationId]
          return next
        })
      }
      if (typing) {
        setTypingChats(current => ({ ...current, [conversationId]: true }))
        typingTimers.set(conversationId, setTimeout(stop, 3000))
      } else {
        stop()
      }
    }

    socket.on('connect', refreshChats)
    socket.on('conversation:new', refreshChats)
    socket.on('conversation:deleted', chatDeleted)
    socket.on('typing:update', receiveTyping)
    socket.on('disconnect', clearTyping)
    socket.connect()
    return () => {
      socket.off('connect', refreshChats)
      socket.off('conversation:new', refreshChats)
      socket.off('conversation:deleted', chatDeleted)
      socket.off('typing:update', receiveTyping)
      socket.off('disconnect', clearTyping)
      for (const timer of typingTimers.values()) clearTimeout(timer)
      socket.disconnect()
    }
  }, [removeChat, socket])

  useEffect(() => {
    const controller = new AbortController()
    request('/conversations', { signal: controller.signal }).then(chats => {
      if (controller.signal.aborted) return
      const available = chats.filter(chat => !removedChats.current.has(chat.id))
      setConversations(available)
      setListStatus({ loading: false })
    }).catch(error => {
      if (!controller.signal.aborted) setListStatus({ loading: false, error: error.message })
    })
    return () => controller.abort()
  }, [request, listAttempt])

  useEffect(() => {
    const controller = new AbortController()
    request('/profile', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setProfile(result)
    }).catch(error => {
      if (!controller.signal.aborted) setProfileError(error.message)
    })
    return () => controller.abort()
  }, [request, profileAttempt])

  function chatFriend(chat) {
    const friendId = chat.participantIds.find(id => id !== userId)
    return chat.friend ?? { displayName: `Chat with …${friendId.slice(-6)}` }
  }

  async function openFriend(friend) {
    const chat = await request('/conversations', { body: { userId: friend.id } })
    if (removedChats.current.has(chat.id)) throw new Error('That chat was deleted. Try opening it again.')
    setConversations(current => [
      { ...chat, friend: current.find(item => item.id === chat.id)?.friend ?? friend },
      ...current.filter(item => item.id !== chat.id),
    ])
    setSelectedId(chat.id)
    setListAttempt(attempt => attempt + 1)
    setDialog(null)
  }

  const selected = conversations.find(chat => chat.id === selectedId)
  const selectedFriend = selected && chatFriend(selected)

  return (
    <main className="workspace">
      <div className={`layout${selected ? ' chat-selected' : ''}`}>
        <aside className="sidebar">
          <header className="sidebar-header">
            <div className="brand"><span className="brand-mark" aria-hidden="true"><ChatIcon /></span><h1>Friend Chat</h1></div>
            <div className="account-row">
              <div className="identity">
                <Avatar name={profile?.username} image={profile?.avatar} />
                <div className="identity-text"><strong>{profile?.username ? `@${profile.username}` : 'Your account'}</strong>
                  <p className="muted">{profile?.phone ?? 'Profile'}</p></div>
              </div>
              <button className="secondary icon-button" aria-label="Profile settings" onClick={() => setDialog('settings')}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path d="M4 7h16M4 12h16M4 17h16" /><path d="M8 4v6m8-1v6m-6-1v6" />
                </svg>
              </button>
            </div>
          </header>
          <ConversationList
            conversations={conversations.map(chat => ({ ...chatFriend(chat), chatId: chat.id, typing: typingChats[chat.id] }))}
            selectedId={selectedId}
            onSelect={setSelectedId}
            status={listStatus}
            onRetry={() => {
              setListStatus({ loading: true })
              setListAttempt(attempt => attempt + 1)
            }}
          />
          <button className="new-chat" type="button" aria-label="New chat" title="New chat" onClick={() => setDialog('search')}>+</button>
        </aside>
        {selected ? (
          <ChatWindow key={selected.id} conversationId={selected.id} name={selectedFriend.displayName}
            avatar={selectedFriend.avatar} onBack={() => setSelectedId(null)}
            onDeleted={() => removeChat(selected.id)}
            userId={userId} friendId={selected.participantIds.find(id => id !== userId)}
            friendTyping={!!typingChats[selected.id]}
            request={request} socket={socket} />
        ) : (
          <section className="conversation empty-chat">
            <div className="empty-content">
              <span className="empty-mark" aria-hidden="true"><ChatIcon /></span>
              <h2>Your conversations start here</h2>
              <p className="muted">Pick a chat on the left, or find someone by username or phone number.</p>
              <button className="secondary" onClick={() => setDialog('search')}>Start a chat</button>
            </div>
          </section>
        )}
      </div>
      {dialog === 'search' && <ChatDialog title="New chat" onClose={() => setDialog(null)}>
        <FriendSearch request={request} userId={userId} onOpen={openFriend} />
      </ChatDialog>}
      {dialog === 'settings' && <ChatDialog title="Profile settings" onClose={() => setDialog(null)}>
        {profile ? <ProfileSettings profile={profile} request={request} onUpdate={setProfile} onSignOut={onSignOut} /> : (
          <div className="stack">
            {profileError ? <><p role="alert">{profileError}</p><button className="secondary" onClick={() => {
              setProfileError('')
              setProfileAttempt(attempt => attempt + 1)
            }}>Retry</button></> : <p role="status">Loading profile...</p>}
            <button className="text-button" onClick={onSignOut}>Sign out</button>
          </div>
        )}
      </ChatDialog>}
    </main>
  )
}

function ChatIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.6-.8L4 20.5l1.2-4.1a8.5 8.5 0 1 1 15.3-4.9Z" />
    <path d="M8 10h8m-8 4h6" />
  </svg>
}

export default function App() {
  const [session, setSession] = useState(() =>
    readSession(localStorage.getItem(tokenKey) ?? sessionStorage.getItem(tokenKey)),
  )
  const [notice, setNotice] = useState('')

  const signOut = useCallback((message = '') => {
    localStorage.removeItem(tokenKey)
    setSession(null)
    setNotice(message)
  }, [])
  const expire = useCallback(token => {
    if (localStorage.getItem(tokenKey) === token) signOut('Your session expired. Sign in again to continue.')
  }, [signOut])

  useEffect(() => {
    const previous = readSession(sessionStorage.getItem(tokenKey))
    if (localStorage.getItem(tokenKey) === null && previous) {
      localStorage.setItem(tokenKey, previous.token)
    }
    sessionStorage.removeItem(tokenKey)

    function syncSession() {
      const nextSession = readSession(localStorage.getItem(tokenKey))
      setSession(current => current?.token === nextSession?.token ? current : nextSession)
    }

    function onStorage(event) {
      if (event.storageArea !== localStorage || (event.key !== tokenKey && event.key !== null)) return
      syncSession()
      setNotice('')
    }

    window.addEventListener('storage', onStorage)
    syncSession()
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!session) return
    const timeout = setTimeout(() => expire(session.token), session.expiresAt - Date.now())
    return () => clearTimeout(timeout)
  }, [session, expire])

  function signIn(token) {
    const nextSession = readSession(token)
    if (!nextSession) throw new Error('The server returned an invalid session.')
    localStorage.setItem(tokenKey, token)
    setNotice('')
    setSession(nextSession)
  }

  return session
    ? <ChatWorkspace key={session.token} session={session} onSignOut={() => signOut()} onExpire={expire} />
    : <PhoneSignIn onSignIn={signIn} notice={notice} />
}

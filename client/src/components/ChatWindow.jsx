import { useEffect, useRef, useState } from 'react'
import { readChatPhoto } from '../chatPhoto.js'
import Avatar from './Avatar.jsx'
import ChatCamera from './ChatCamera.jsx'
import ChatDialog from './ChatDialog.jsx'

const historyLimit = 50
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' })
const emojis = ['😀', '😂', '😍', '🥹', '😊', '😎', '🤔', '😢', '😮', '❤️', '💚', '👍', '👋', '🙏', '🎉', '🔥']

function Sticker({ sticker }) {
  return <span className="sticker" data-color={sticker.color}>
    <span aria-hidden="true">{sticker.emoji}</span><strong>{sticker.label}</strong>
  </span>
}

function mergeMessages(current, incoming) {
  const byId = new Map(current.map(message => [message.id, message]))
  for (const message of incoming) {
    const previous = byId.get(message.id)
    if (!previous || (message.revision ?? 0) > (previous.revision ?? 0)) byId.set(message.id, message)
  }
  return [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  ).slice(-historyLimit)
}

export default function ChatWindow({ conversationId, name, avatar, onBack, onDeleted, userId, friendId, friendTyping, request, socket }) {
  const [messages, setMessages] = useState([])
  const [history, setHistory] = useState({ loading: true })
  const [attempt, setAttempt] = useState(0)
  const [live, setLive] = useState(false)
  const [presence, setPresence] = useState(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [picker, setPicker] = useState(null)
  const [stickers, setStickers] = useState(null)
  const [pickerError, setPickerError] = useState('')
  const [loadingStickers, setLoadingStickers] = useState(false)
  const [photo, setPhoto] = useState(null)
  const [preparingPhoto, setPreparingPhoto] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [deleteChatOpen, setDeleteChatOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [changing, setChanging] = useState(false)
  const [actionError, setActionError] = useState('')
  const lastTyping = useRef(null)
  const input = useRef(null)
  const thread = useRef(null)
  const path = `/conversations/${conversationId}/messages`

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const saved = await request(`${path}?limit=${historyLimit}`, { signal: controller.signal })
        if (controller.signal.aborted) return
        setMessages(current => mergeMessages(current, saved))
        setHistory({ loading: false })
      } catch (error) {
        if (!controller.signal.aborted) setHistory({ loading: false, error: error.message })
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt, live, path, request])

  useEffect(() => {
    let active = true

    async function join() {
      try {
        const result = await socket.timeout(5000).emitWithAck('conversation:join', { conversationId })
        if (!active || !socket.connected) return
        setLive(result.ok)
        setPresence(result.ok ? result.presence : null)
      } catch {
        if (active) offline()
      }
    }

    function receive(message) {
      if (message.conversationId === conversationId) {
        setMessages(current => mergeMessages(current, [{ ...message, animate: message.senderId === friendId }]))
      }
    }

    function receivePresence(update) {
      if (update.userId === friendId) setPresence(current => ({ ...current, ...update }))
    }

    function receiveUpdate(message) {
      if (message.conversationId === conversationId) {
        setMessages(current => mergeMessages(current, [message]))
        if (message.deletedAt) setEditing(current => current?.id === message.id ? null : current)
      }
    }

    function offline() {
      lastTyping.current = null
      setLive(false)
      setPresence(null)
    }

    socket.on('message:new', receive)
    socket.on('message:updated', receiveUpdate)
    socket.on('presence:update', receivePresence)
    socket.on('connect', join)
    socket.on('disconnect', offline)
    if (socket.connected) void join()
    return () => {
      active = false
      socket.off('message:new', receive)
      socket.off('message:updated', receiveUpdate)
      socket.off('presence:update', receivePresence)
      socket.off('connect', join)
      socket.off('disconnect', offline)
      if (socket.connected) socket.emit('conversation:leave', { conversationId })
    }
  }, [conversationId, friendId, socket])

  useEffect(() => {
    const element = thread.current
    element.scrollTop = element.scrollHeight
  }, [messages, friendTyping])

  function announceTyping(typing, timestamp) {
    if (!live || !socket.connected) return
    if (!typing && lastTyping.current === null) return
    if (typing && lastTyping.current !== null && timestamp - lastTyping.current < 1000) return
    lastTyping.current = typing ? timestamp : null
    socket.emit('typing:set', { conversationId, typing })
  }

  function updateText(value, timestamp) {
    setText(value)
    announceTyping(!!value.trim(), timestamp)
  }

  async function togglePicker(kind) {
    setPicker(current => current === kind ? null : kind)
    if (kind !== 'stickers' || stickers || loadingStickers || picker === kind) return
    setLoadingStickers(true)
    setPickerError('')
    try {
      setStickers(await request('/conversations/stickers'))
    } catch (error) {
      setPickerError(error.message)
    } finally {
      setLoadingStickers(false)
    }
  }

  function addEmoji(emoji, timestamp) {
    const start = input.current.selectionStart ?? text.length
    const end = input.current.selectionEnd ?? start
    const next = text.slice(0, start) + emoji + text.slice(end)
    if (next.length > 2000) return
    updateText(next, timestamp)
    input.current.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(start + emoji.length, start + emoji.length))
  }

  async function send(body) {
    if (sending || preparingPhoto) return
    announceTyping(false)
    setSending(true)
    setSendError('')
    try {
      const message = await request(path, { body })
      setMessages(current => mergeMessages(current, [message]))
      if (body.text) setText('')
      if (body.image) setPhoto(null)
      setPicker(null)
    } catch (error) {
      setSendError(error.message)
    } finally {
      setSending(false)
    }
  }

  async function selectPhoto(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    setPreparingPhoto(true)
    setSendError('')
    try {
      setPhoto(await readChatPhoto(file))
      setPicker(null)
    } catch (error) {
      setSendError(error.message)
    } finally {
      setPreparingPhoto(false)
    }
  }

  async function changeMessage(id, method, body) {
    if (changing) return
    setChanging(true)
    setActionError('')
    try {
      const updated = await request(`${path}/${id}`, { method, body })
      setMessages(current => mergeMessages(current, [updated]))
      setEditing(current => current?.id === id ? null : current)
    } catch (error) {
      setActionError(error.message)
    } finally {
      setChanging(false)
    }
  }

  async function deleteChat() {
    if (changing || sending) return
    setChanging(true)
    setActionError('')
    try {
      await request(`/conversations/${conversationId}`, { method: 'DELETE' })
      onDeleted()
    } catch (error) {
      setActionError(error.message)
    } finally {
      setChanging(false)
    }
  }

  return (
    <section className="conversation" aria-label={name}>
      <header className="chat-header">
        <button type="button" className="secondary icon-button mobile-back" onClick={onBack} aria-label="Back to chats">‹</button>
        <div className="identity"><Avatar name={name} image={avatar} /><div className="identity-text"><h2>{name}</h2>
        <span className={`live-status${presence?.online ? ' is-live' : ''}`} role="status">
          {friendTyping ? 'Typing…' : !live ? 'Live updates unavailable' : presence?.online ? 'Online' : presence?.lastSeen
            ? <>Last seen <time dateTime={presence.lastSeen}>{timeFormat.format(new Date(presence.lastSeen))}</time></>
            : 'Offline · Last seen unknown'}
        </span></div></div>
        <button type="button" className="secondary chat-delete" disabled={changing || sending} onClick={() => {
          setActionError('')
          setDeleteChatOpen(true)
        }}>Delete chat</button>
      </header>
      <div className="thread" ref={thread} tabIndex={0} aria-label="Message history">
        {history.loading && <p className="muted" role="status">Loading messages…</p>}
        {history.error && <p role="alert">{history.error}</p>}
        {!history.loading && !history.error && !messages.length && <p className="muted">No messages yet. Say hello!</p>}
        <ol className="messages" aria-live="polite">
          {messages.map(message => (
            <li key={message.id} className={`message${message.senderId === userId ? ' mine' : ''}${message.animate ? ' incoming' : ''}`}>
              {message.deletedAt ? <p className="message-deleted">Message deleted</p>
                : message.image ? <img className="message-photo" src={message.image} alt="Photo shared in chat" loading="lazy"
                  onLoad={() => { if (thread.current) thread.current.scrollTop = thread.current.scrollHeight }} />
                  : message.sticker ? <Sticker sticker={message.sticker} /> : <p>{message.text}</p>}
              <time dateTime={message.createdAt}>{timeFormat.format(new Date(message.createdAt))}</time>
              {message.editedAt && <span className="message-edited">Edited</span>}
              {!message.deletedAt && message.senderId === userId && (editing?.id === message.id ? (
                <form className="message-actions" onSubmit={event => {
                  event.preventDefault()
                  if (editing.text.trim()) void changeMessage(message.id, 'PATCH', { text: editing.text })
                }}>
                  <input aria-label="Edit message text" maxLength={2000} value={editing.text}
                    onChange={event => setEditing({ id: message.id, text: event.target.value })} />
                  <button type="submit" disabled={changing || !editing.text.trim()}>Save</button>
                  <button type="button" className="secondary" disabled={changing} onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : (
                <div className="message-actions">
                  {message.text && <button type="button" className="text-button" disabled={changing}
                    onClick={() => { setActionError(''); setEditing({ id: message.id, text: message.text }) }}>Edit</button>}
                  <button type="button" className="text-button" disabled={changing}
                    onClick={() => void changeMessage(message.id, 'DELETE')}>Delete</button>
                </div>
              ))}
            </li>
          ))}
        </ol>
        {friendTyping && <div className="typing-bubble" role="status" aria-label={`${name} is typing`}>
          <span /><span /><span />
        </div>}
      </div>
      <form className="composer" onSubmit={event => {
        event.preventDefault()
        if (photo) void send({ image: photo })
        else if (text.trim()) void send({ text: text.trim() })
      }}>
        {actionError && !deleteChatOpen && <p role="alert">{actionError}</p>}
        {sendError && <p role="alert">{sendError}</p>}
        {preparingPhoto && <p role="status">Preparing photo…</p>}
        {photo && <div className="photo-draft">
          <img src={photo} alt="Photo ready to send" />
          <button type="button" className="secondary" disabled={sending} onClick={() => setPhoto(null)}>Remove photo</button>
        </div>}
        {picker === 'photo' && <div className="composer-picker" aria-label="Add a photo">
          <label className="photo-picker secondary">Choose photo
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={preparingPhoto || sending} onChange={selectPhoto} />
          </label>
          <button type="button" className="secondary" disabled={preparingPhoto || sending}
            onClick={() => { setSendError(''); setCameraOpen(true) }}>Use camera</button>
        </div>}
        {picker === 'emoji' && <div className="composer-picker" aria-label="Emoji picker">
          {emojis.map(emoji => <button key={emoji} type="button" className="secondary" disabled={sending}
            onMouseDown={event => event.preventDefault()} onClick={event => addEmoji(emoji, event.timeStamp)}>{emoji}</button>)}
        </div>}
        {picker === 'stickers' && <div className="composer-picker" aria-label="Sticker picker">
          {loadingStickers && <p role="status">Loading stickers…</p>}
          {pickerError && <p role="alert">{pickerError} Close and reopen to retry.</p>}
          {stickers?.map(sticker => <button key={sticker.id} type="button" className="secondary sticker-button" disabled={sending}
            aria-label={`Send sticker: ${sticker.label}`} onClick={() => send({ stickerId: sticker.id })}><Sticker sticker={sticker} /></button>)}
        </div>}
        <label htmlFor="message">Message</label>
        <div className="composer-controls">
          <button type="button" className="secondary icon-button" aria-label="Add photo" aria-expanded={picker === 'photo'}
            onClick={() => togglePicker('photo')}>+</button>
          <button type="button" className="secondary icon-button" aria-label="Emojis" aria-expanded={picker === 'emoji'}
            onClick={() => togglePicker('emoji')}>☺</button>
          <button type="button" className="secondary icon-button" aria-label="Stickers" aria-expanded={picker === 'stickers'}
            onClick={() => togglePicker('stickers')}>✦</button>
          <input id="message" ref={input} placeholder="Write a message…" value={text} maxLength={2000} disabled={sending}
            onBlur={() => announceTyping(false)} onChange={event => updateText(event.target.value, event.timeStamp)} />
          <button disabled={sending || preparingPhoto || (!photo && !text.trim())}>
            {sending ? 'Sending…' : photo ? 'Send photo' : 'Send'}</button>
        </div>
        {(!live || history.error) && <button type="button" className="text-button" disabled={history.loading}
          onClick={() => {
            setHistory({ loading: true })
            setAttempt(value => value + 1)
          }}>Refresh history</button>}
      </form>
      {cameraOpen && <ChatCamera onClose={() => setCameraOpen(false)} onCapture={image => {
        setPhoto(image)
        setPicker(null)
        setCameraOpen(false)
      }} />}
      {deleteChatOpen && <ChatDialog title="Delete chat for both?" onClose={() => { if (!changing) setDeleteChatOpen(false) }}>
        <div className="stack">
          <p>This permanently removes the conversation and its messages for both people.</p>
          {actionError && <p role="alert">{actionError}</p>}
          <button type="button" className="danger-button" disabled={changing} onClick={deleteChat}>
            {changing ? 'Deleting…' : 'Delete for both'}</button>
          <button type="button" className="secondary" disabled={changing} onClick={() => setDeleteChatOpen(false)}>Cancel</button>
        </div>
      </ChatDialog>}
    </section>
  )
}

export default function ConversationList({ conversations, selectedId, onSelect, status, onRetry }) {
  return (
    <section className="sidebar-section">
      <h2>Chats</h2>
      {status.loading && <p role="status" className="muted">Loading conversations…</p>}
      {status.error && (
        <div className="stack"><p role="alert">{status.error}</p>
          <button className="secondary" onClick={onRetry}>Retry</button>
        </div>
      )}
      {!status.loading && !status.error && !conversations.length && <p className="muted">No conversations yet.</p>}
      <ul className="conversation-list">
        {conversations.map(({ chatId, displayName, username, avatar, typing }) => (
          <li key={chatId}><button className="conversation-button identity" aria-pressed={chatId === selectedId}
            onClick={() => onSelect(chatId)}>
            <Avatar name={displayName} image={avatar} />
            <span className="identity-text"><strong>{displayName}</strong>
              <span className={typing ? 'is-live' : 'muted'}>{typing ? 'Typing…' : username ? `@${username}` : 'Direct message'}</span></span>
          </button></li>
        ))}
      </ul>
    </section>
  )
}
import Avatar from './Avatar.jsx'


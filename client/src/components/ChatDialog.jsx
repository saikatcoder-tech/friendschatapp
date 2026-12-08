import { useEffect, useRef } from 'react'

export default function ChatDialog({ title, onClose, children }) {
  const dialog = useRef(null)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} aria-label={title} onCancel={event => {
      event.preventDefault()
      onClose()
    }}>
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button type="button" className="secondary icon-button" aria-label="Close" onClick={onClose}>×</button>
      </div>
      {children}
    </dialog>
  )
}

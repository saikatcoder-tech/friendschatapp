import { useEffect, useRef, useState } from 'react'
import { encodeChatPhoto } from '../chatPhoto.js'
import ChatDialog from './ChatDialog.jsx'

export default function ChatCamera({ onCapture, onClose }) {
  const video = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let stream
    const preview = video.current

    async function openCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (!active) {
          stream.getTracks().forEach(track => track.stop())
          return
        }
        preview.srcObject = stream
        await preview.play()
        if (active) setReady(true)
      } catch (error) {
        if (active) setError(error.name === 'NotAllowedError' ? 'Allow camera access, or use Choose photo instead.' : error.message)
      }
    }

    void openCamera()
    return () => {
      active = false
      stream?.getTracks().forEach(track => track.stop())
      preview.srcObject = null
    }
  }, [])

  function capture() {
    try {
      const source = video.current
      onCapture(encodeChatPhoto(source, source.videoWidth, source.videoHeight))
    } catch (error) {
      setError(error.message)
    }
  }

  return <ChatDialog title="Take a photo" onClose={onClose}>
    <div className="stack">
      <video className="camera-preview" ref={video} autoPlay playsInline muted aria-label="Camera preview" />
      {error ? <p role="alert">{error}</p> : !ready && <p role="status">Opening camera…</p>}
      <button type="button" onClick={capture} disabled={!ready}>Capture photo</button>
    </div>
  </ChatDialog>
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { getAudioContext } from './tone'

/** Containers to try, best first: Chrome/Edge/Firefox record WebM, Safari MP4. */
const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'] as const

/** The first recording format this browser supports, or '' to let it choose. */
export function pickMimeType(isSupported: (type: string) => boolean): string {
  return MIME_TYPES.find((type) => isSupported(type)) ?? ''
}

/** File extension for a recorded MIME type. */
export function extensionFor(mime: string): string {
  if (mime.startsWith('audio/mp4')) return 'm4a'
  if (mime.startsWith('audio/ogg')) return 'ogg'
  return 'webm'
}

/** Download name for a take, e.g. pitch-tracker-2026-11-22-1530.webm. */
export function takeFileName(date: Date, mime: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `pitch-tracker-${stamp}.${extensionFor(mime)}`
}

export type Take = {
  id: number
  url: string
  name: string
  seconds: number
}

export type RecorderStatus = 'idle' | 'recording' | 'unsupported' | 'error'

/**
 * Records a mix of live audio streams (your mic, and the song when the app is
 * hearing it) into takes you can replay and download. Streams can join while
 * recording, e.g. when the song starts after you hit record.
 */
export function useRecorder(streams: [MediaStream | null, MediaStream | null]) {
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [takes, setTakes] = useState<Take[]>([])
  const [elapsed, setElapsed] = useState(0)
  const session = useRef<{
    recorder: MediaRecorder
    ctx: AudioContext
    destination: MediaStreamAudioDestinationNode
    sources: Map<MediaStream, MediaStreamAudioSourceNode>
    startedAt: number
    timer: number
  } | null>(null)
  const nextId = useRef(1)

  const connect = useCallback((list: (MediaStream | null)[]) => {
    const s = session.current
    if (!s) return
    const { ctx } = s
    for (const stream of list) {
      if (!stream || s.sources.has(stream) || stream.getAudioTracks().length === 0) continue
      const node = ctx.createMediaStreamSource(stream)
      node.connect(s.destination)
      s.sources.set(stream, node)
    }
  }, [])

  const start = useCallback(
    (initial: (MediaStream | null)[]) => {
      if (session.current) return true
      if (typeof MediaRecorder === 'undefined') {
        setStatus('unsupported')
        return false
      }
      try {
        const ctx = getAudioContext()
        // Called from a tap, so the context may still be waking up.
        if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
        const destination = ctx.createMediaStreamDestination()
        const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t))
        const recorder = new MediaRecorder(destination.stream, mimeType ? { mimeType } : undefined)
        const chunks: Blob[] = []
        const startedAt = performance.now()
        recorder.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data)
        }
        recorder.onstop = () => {
          const type = recorder.mimeType || mimeType || 'audio/webm'
          const blob = new Blob(chunks, { type })
          if (!blob.size) return
          const seconds = (performance.now() - startedAt) / 1000
          setTakes((list) => [{ id: nextId.current++, url: URL.createObjectURL(blob), name: takeFileName(new Date(), type), seconds }, ...list])
        }
        const timer = window.setInterval(() => setElapsed((performance.now() - startedAt) / 1000), 250)
        session.current = { ctx, recorder, destination, sources: new Map(), startedAt, timer }
        connect(initial)
        recorder.start(1000)
        setElapsed(0)
        setStatus('recording')
        return true
      } catch (error) {
        console.warn('Recording unavailable:', error)
        session.current = null
        setStatus('error')
        return false
      }
    },
    [connect],
  )

  const stop = useCallback(() => {
    const s = session.current
    if (!s) return
    session.current = null
    window.clearInterval(s.timer)
    if (s.recorder.state !== 'inactive') s.recorder.stop()
    s.sources.forEach((node) => node.disconnect())
    setStatus('idle')
  }, [])

  const remove = useCallback((id: number) => {
    setTakes((list) => {
      const gone = list.find((t) => t.id === id)
      if (gone) URL.revokeObjectURL(gone.url)
      return list.filter((t) => t.id !== id)
    })
  }, [])

  // A stream that starts mid-take (the song, or the mic) joins the mix.
  const [first = null, second = null] = streams
  useEffect(() => connect([first, second]), [connect, first, second])

  useEffect(() => () => stop(), [stop])

  return { status, takes, elapsed, start, stop, remove }
}

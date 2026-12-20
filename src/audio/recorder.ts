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

/**
 * The mic is opened without auto gain (it smears pitch), so a voice arrives far
 * below a song playing at full level. Mixed as they come, the voice is buried.
 */
const VOICE_BOOST = 5
/** After the limiter (which adds its own make-up gain), so a held loud note and the song still fit under full scale. */
const VOICE_TRIM = 0.6
/** The song is turned down to leave room for the voice on top. */
const SONG_LEVEL = 0.4
/** Time constant for level changes, in seconds, so moving the balance never clicks. */
const MIX_RAMP = 0.03

export const DEFAULT_BALANCE = 0.5

/** A saved balance, or the default when it is missing or not a number from 0 to 1. */
export function parseBalance(value: string | null): number {
  const n = value === null || value.trim() === '' ? NaN : Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : DEFAULT_BALANCE
}

/**
 * Gains for the voice and the song at a balance from 0 (voice only) to 1 (song
 * only). In the middle both play at their full level; either side fades the other.
 */
export function mixGains(balance: number): { voice: number; song: number } {
  const b = Math.min(1, Math.max(0, Number.isFinite(balance) ? balance : DEFAULT_BALANCE))
  return { voice: VOICE_BOOST * Math.min(1, 2 * (1 - b)), song: SONG_LEVEL * Math.min(1, 2 * b) }
}

export type Take = {
  id: number
  url: string
  name: string
  seconds: number
}

export type RecorderStatus = 'idle' | 'recording' | 'unsupported' | 'error'

/**
 * Records your voice mixed with the song (when the app is hearing it) into
 * takes you can replay and download. The voice is boosted and limited, the
 * song turned down, and `balance` (0 voice only, 1 song only) shifts between
 * them, also mid-take. Streams can join while recording, e.g. when the song
 * starts after you hit record.
 */
export function useRecorder(voice: MediaStream | null, song: MediaStream | null, balance = DEFAULT_BALANCE) {
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [takes, setTakes] = useState<Take[]>([])
  const [elapsed, setElapsed] = useState(0)
  const session = useRef<{
    recorder: MediaRecorder
    ctx: AudioContext
    destination: MediaStreamAudioDestinationNode
    voiceBus: GainNode
    songBus: GainNode
    limiter: DynamicsCompressorNode
    trim: GainNode
    sources: Map<MediaStream, MediaStreamAudioSourceNode>
    startedAt: number
    timer: number
  } | null>(null)
  const nextId = useRef(1)
  const balanceRef = useRef(balance)
  balanceRef.current = balance

  const connect = useCallback((voiceStream: MediaStream | null, songStream: MediaStream | null) => {
    const s = session.current
    if (!s) return
    const { ctx } = s
    for (const [stream, bus] of [[voiceStream, s.voiceBus], [songStream, s.songBus]] as const) {
      if (!stream || s.sources.has(stream) || stream.getAudioTracks().length === 0) continue
      const node = ctx.createMediaStreamSource(stream)
      node.connect(bus)
      s.sources.set(stream, node)
    }
  }, [])

  const start = useCallback(
    (voiceStream: MediaStream | null, songStream: MediaStream | null) => {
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
        const gains = mixGains(balanceRef.current)
        const voiceBus = ctx.createGain()
        voiceBus.gain.value = gains.voice
        const songBus = ctx.createGain()
        songBus.gain.value = gains.song
        // Holds a boosted loud note under full scale instead of letting it clip.
        const limiter = ctx.createDynamicsCompressor()
        limiter.threshold.value = -14
        limiter.knee.value = 6
        limiter.ratio.value = 20
        limiter.attack.value = 0.003
        limiter.release.value = 0.25
        const trim = ctx.createGain()
        trim.gain.value = VOICE_TRIM
        voiceBus.connect(limiter).connect(trim).connect(destination)
        songBus.connect(destination)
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
        session.current = { ctx, recorder, destination, voiceBus, songBus, limiter, trim, sources: new Map(), startedAt, timer }
        connect(voiceStream, songStream)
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
    s.voiceBus.disconnect()
    s.songBus.disconnect()
    s.limiter.disconnect()
    s.trim.disconnect()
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
  useEffect(() => connect(voice, song), [connect, voice, song])

  useEffect(() => {
    const s = session.current
    if (!s) return
    const gains = mixGains(balance)
    s.voiceBus.gain.setTargetAtTime(gains.voice, s.ctx.currentTime, MIX_RAMP)
    s.songBus.gain.setTargetAtTime(gains.song, s.ctx.currentTime, MIX_RAMP)
  }, [balance])

  useEffect(() => () => stop(), [stop])

  return { status, takes, elapsed, start, stop, remove }
}

// The YouTube IFrame Player, loaded on demand when a link is added. The video
// plays in YouTube's own embedded player (nothing is downloaded); the app
// reads the playback position to keep the singer's line in sync.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { VideoClock } from './song'

type YTPlayer = {
  getCurrentTime(): number
  getPlayerState(): number
  getPlaybackRate(): number
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getDuration(): number
  loadVideoById(videoId: string): void
  cueVideoById(videoId: string): void
  getVideoData?(): { video_id?: string }
  destroy(): void
}

type YTNamespace = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: { onReady?: () => void; onError?: (event: { data: number }) => void; onStateChange?: (event: { data: number }) => void }
    },
  ) => YTPlayer
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

const PLAYING = 1
const BUFFERING = 3

let api: Promise<YTNamespace> | null = null

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  api ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      if (window.YT) resolve(window.YT)
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    script.onerror = () => {
      api = null
      script.remove()
      reject(new Error('The YouTube player could not load. Check your connection, or allow youtube.com if an ad or content blocker is on.'))
    }
    document.head.append(script)
  })
  return api
}

/** What YouTube's numeric player errors mean for the person using the app. */
export function playerErrorMessage(code: number): string {
  if (code === 101 || code === 150 || code === 153) return 'This video’s owner doesn’t allow it to play on other sites. Try another upload of the song, such as a lyric or audio video.'
  if (code === 100) return 'That video was not found. It may be private or removed.'
  if (code === 2) return 'That link doesn’t point to a playable video.'
  return 'The video can’t be played here.'
}

export type PlayerStatus = 'idle' | 'loading' | 'ready' | 'error'

/**
 * The embedded player for `videoId`. The player is made once and reused: a new
 * link swaps the video inside it, so tab-audio sharing and recording carry on.
 * A video picked inside the player itself (an end screen, a playlist) is
 * reported through `onVideoChange` so the app can follow it.
 */
export function useYouTube(host: RefObject<HTMLDivElement | null>, videoId: string | null, onVideoChange?: (id: string) => void) {
  const [status, setStatus] = useState<PlayerStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [ended, setEnded] = useState(false)
  const [playing, setPlaying] = useState(false)
  const player = useRef<YTPlayer | null>(null)
  const ready = useRef(false)
  const clock = useRef(new VideoClock())
  /** The video the player holds now. */
  const shown = useRef<string | null>(null)
  const wanted = useRef(videoId)
  wanted.current = videoId
  const onChange = useRef(onVideoChange)
  onChange.current = onVideoChange
  const hasVideo = videoId !== null

  // Make the player when a first video is chosen; drop it when there is none.
  useEffect(() => {
    const element = host.current
    const first = wanted.current
    if (!hasVideo || !first || !element) {
      setStatus('idle')
      return
    }
    let cancelled = false
    let poll = 0
    // YouTube replaces the element it is given, so hand it a child React doesn't own.
    const mount = document.createElement('div')
    element.replaceChildren(mount)
    setStatus('loading')
    setError(null)
    clock.current = new VideoClock()
    shown.current = first

    const sync = () => {
      const p = player.current
      if (!p || !ready.current) return
      // A video started from inside the player: follow it on a fresh timeline.
      const id = p.getVideoData?.().video_id
      if (id && id !== shown.current) {
        shown.current = id
        clock.current = new VideoClock()
        onChange.current?.(id)
      }
      const state = p.getPlayerState()
      setEnded(state === 0)
      const isPlaying = state === PLAYING
      clock.current.report(p.getCurrentTime(), isPlaying, performance.now(), p.getPlaybackRate())
      setPlaying(isPlaying || state === BUFFERING)
    }

    loadApi()
      .then((YT) => {
        if (cancelled) return
        player.current = new YT.Player(mount, {
          videoId: first,
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              if (cancelled) return
              ready.current = true
              // The link may have changed while the player was loading.
              const latest = wanted.current
              if (latest && latest !== shown.current) {
                shown.current = latest
                player.current?.cueVideoById(latest)
              }
              setStatus('ready')
              poll = window.setInterval(sync, 100)
            },
            onStateChange: sync,
            onError: (event) => {
              if (cancelled) return
              setStatus('error')
              setError(playerErrorMessage(event.data))
            },
          },
        })
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        setStatus('error')
        setError(reason instanceof Error ? reason.message : String(reason))
      })

    return () => {
      cancelled = true
      ready.current = false
      window.clearInterval(poll)
      player.current?.destroy()
      player.current = null
      shown.current = null
      element.replaceChildren()
      setPlaying(false)
      setEnded(false)
    }
  }, [host, hasVideo])

  // Another link: swap the video in the same player, ready to play.
  useEffect(() => {
    const p = player.current
    if (!videoId || !p || !ready.current || videoId === shown.current) return
    shown.current = videoId
    clock.current = new VideoClock()
    setError(null)
    setStatus('ready')
    p.cueVideoById(videoId)
  }, [videoId])

  const play = useCallback(() => player.current?.playVideo(), [])
  const pause = useCallback(() => player.current?.pauseVideo(), [])
  const restart = useCallback(() => {
    player.current?.seekTo(0, true)
    player.current?.playVideo()
  }, [])
  const seek = useCallback((seconds: number) => {
    const p = player.current
    if (!p || !ready.current || !Number.isFinite(seconds)) return
    const duration = p.getDuration()
    const target = Math.max(0, seconds)
    p.seekTo(Number.isFinite(duration) && duration > 0 ? Math.min(target, duration) : target, true)
    p.playVideo()
  }, [])
  const position = useCallback(() => {
    const p = player.current
    if (!p || !ready.current) return 0
    const seconds = p.getCurrentTime()
    return Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  }, [])

  return { status, error, playing, ended, clock, play, pause, restart, seek, position }
}

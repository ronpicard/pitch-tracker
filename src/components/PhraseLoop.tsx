import { useEffect, useRef, useState } from 'react'

type PhraseLoopProps = {
  position: () => number
  seek: (seconds: number) => void
  playing: boolean
  ended: boolean
}

function formatTime(seconds: number): string {
  const wholeSeconds = Math.floor(seconds)
  const minutes = Math.floor(wholeSeconds / 60)
  const remainder = wholeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

export function PhraseLoop({ position, seek, playing, ended }: PhraseLoopProps) {
  const [start, setStart] = useState<number | null>(null)
  const [end, setEnd] = useState<number | null>(null)
  const [error, setError] = useState('')
  const seekPending = useRef(false)

  useEffect(() => {
    if (start === null || end === null) return
    if (ended && !seekPending.current) {
      seekPending.current = true
      seek(start)
      return
    }
    if (!playing) return
    const timer = window.setInterval(() => {
      const seconds = position()
      if (seconds < end) {
        // The player may report the old time for several polls after a seek.
        seekPending.current = false
      } else if (!seekPending.current) {
        seekPending.current = true
        seek(start)
      }
    }, 120)
    return () => window.clearInterval(timer)
  }, [end, ended, playing, position, seek, start])

  function clearLoop() {
    setStart(null)
    setEnd(null)
    setError('')
    seekPending.current = false
  }

  function replayLastTenSeconds() {
    clearLoop()
    seek(Math.max(0, position() - 10))
  }

  function markStart() {
    setStart(position())
    setEnd(null)
    setError('')
    seekPending.current = false
  }

  function markEnd() {
    if (start === null) return
    const seconds = position()
    if (seconds - start < 1) {
      setError('Choose an end at least one second after the start.')
      return
    }
    setEnd(seconds)
    setError('')
    seekPending.current = true
    seek(start)
  }

  return (
    <details className="phrase-loop">
      <summary>Practice a section</summary>
      <div className="row">
        <button type="button" className="chip" onClick={replayLastTenSeconds}>Replay last 10 seconds</button>
        <button type="button" className="chip" onClick={markStart}>Mark start</button>
        <button type="button" className="chip" onClick={markEnd} disabled={start === null}>Mark end and loop</button>
        <button type="button" className="chip" onClick={clearLoop} disabled={start === null}>Clear loop</button>
      </div>
      {start !== null && <p>Start {formatTime(start)}{end !== null && ` · End ${formatTime(end)}`}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}

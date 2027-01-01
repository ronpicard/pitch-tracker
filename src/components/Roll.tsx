import { useEffect, useRef } from 'react'
import { isBlackKey, noteFromMidi } from '../audio/notes'
import { accuracy, centsOff, midiToY, timeAxis, yToMidi, type Range, type Sample } from '../roll'

const GUTTER = 48
/** Samples further apart than this are drawn as separate phrases. */
const MAX_GAP = 0.12

const COLORS = {
  bg: '#0b1020',
  laneBlack: '#070a16',
  line: '#1e2944',
  lineC: '#3f5080',
  gutter: '#10162b',
  label: '#eef2ff',
  labelMuted: '#8a98c2',
  activeLabel: '#65f5cc',
  activeLane: 'rgba(101, 245, 204, 0.10)',
  target: 'rgba(255, 166, 43, 0.2)',
  targetLine: '#ffa62b',
  good: '#3dff9a',
  ok: '#ffd23f',
  off: '#ff4d6d',
  grid: 'rgba(160, 180, 255, 0.07)',
  /** The singer: a solid cyan line over a faint band to aim for. */
  singer: '#38d9ff',
  singerAhead: 'rgba(56, 217, 255, 0.5)',
  singerBand: 'rgba(56, 217, 255, 0.16)',
  /** Accuracy colours, faded for the singer's notes still to come. */
  goodAhead: 'rgba(61, 255, 154, 0.45)',
  okAhead: 'rgba(255, 210, 63, 0.45)',
  offAhead: 'rgba(255, 77, 109, 0.45)',
  /** You, in song mode, so the two lines never look alike. */
  you: '#ffa62b',
  now: 'rgba(238, 242, 255, 0.35)',
}

type Props = {
  samples: React.RefObject<Sample[]>
  /** Current time on the samples' clock; frozen while paused. */
  now: () => number
  range: Range
  windowSeconds: number
  target: number | null
  a4: number
  onPick: (midi: number) => void
  /** The singer's line for a time span, drawn as a wide band under yours. */
  reference?: (from: number, to: number) => Sample[]
  singerMidi?: number | null
  /** Your pitch line's width in CSS pixels. */
  lineWidth?: number
  /** Draw your line in one fixed colour (song mode) instead of by accuracy. */
  solo?: boolean
  /** Song mode: colour both your line and the singer's by how close each is to a note. */
  accuracyColours?: boolean
  /** Original left-hand scale and centered playhead. */
  classic?: boolean
}

/** Canvas piano roll with a note scale and a scrolling pitch history. */
export function Roll({ samples, now, range, windowSeconds, target, a4, onPick, reference, singerMidi, lineWidth = 1, solo = false, accuracyColours = false, classic = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const props = useRef({ now, range, windowSeconds, target, a4, reference, singerMidi, lineWidth, solo, accuracyColours, classic })
  props.current = { now, range, windowSeconds, target, a4, reference, singerMidi, lineWidth, solo, accuracyColours, classic }

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let raf = 0
    let shown = { ...props.current.range }

    const draw = () => {
      raf = requestAnimationFrame(draw)
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const { now, range, windowSeconds, target, reference, singerMidi, lineWidth, solo, accuracyColours, classic } = props.current
      const graded = !solo || accuracyColours
      const gradeOf = (midi: number) => accuracy(centsOff(midi, target))
      const colorOf = (s: Sample) => (graded ? COLORS[gradeOf(s.midi!)] : COLORS.you)
      // Ease the visible window so range changes glide instead of jump.
      shown = { low: shown.low + (range.low - shown.low) * 0.12, high: shown.high + (range.high - shown.high) * 0.12 }
      if (Math.abs(shown.low - range.low) < 0.01) shown = { ...range }
      const lanes = shown.high - shown.low + 1
      const laneH = h / lanes
      const t = now()
      const plotLeft = classic ? GUTTER : 0
      const plotWidth = w - GUTTER
      const plotRight = plotLeft + plotWidth
      const { past, ahead, xOf } = timeAxis(t, windowSeconds, plotLeft, plotRight, classic)
      const list = samples.current ?? []
      const latest = list[list.length - 1]
      const active = !classic && latest?.midi != null && Math.abs(t - latest.t) < MAX_GAP ? Math.round(latest.midi) : null

      const singerNote = !classic && reference && singerMidi != null ? Math.round(singerMidi) : null
      const micLabel = reference ? COLORS.you : COLORS.activeLabel
      const micLane = reference ? COLORS.target : COLORS.activeLane

      ctx.fillStyle = COLORS.bg
      ctx.fillRect(0, 0, w, h)

      // Lanes
      for (let m = Math.floor(shown.low) - 1; m <= Math.ceil(shown.high) + 1; m++) {
        const y = midiToY(m, shown, h)
        if (isBlackKey(m)) {
          ctx.fillStyle = COLORS.laneBlack
          ctx.fillRect(plotLeft, y - laneH / 2, plotWidth, laneH)
        }
        if (m === target) {
          ctx.fillStyle = COLORS.target
          ctx.fillRect(plotLeft, y - laneH / 2, plotWidth, laneH)
        }
        if (m === active || m === singerNote) {
          ctx.fillStyle = m === singerNote ? COLORS.singerBand : micLane
          ctx.fillRect(plotLeft, y - laneH / 2, plotWidth, laneH)
        }
        const pc = ((m % 12) + 12) % 12
        ctx.strokeStyle = pc === 0 ? COLORS.lineC : COLORS.line
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(plotLeft, Math.round(y + laneH / 2) + 0.5)
        ctx.lineTo(plotRight, Math.round(y + laneH / 2) + 0.5)
        ctx.stroke()
      }

      if (target !== null) {
        const y = midiToY(target, shown, h)
        ctx.strokeStyle = COLORS.targetLine
        ctx.setLineDash([6, 6])
        ctx.beginPath()
        ctx.moveTo(plotLeft, y)
        ctx.lineTo(plotRight, y)
        ctx.stroke()
        ctx.setLineDash([])
      }

      // One-second grid moving with time.
      ctx.strokeStyle = COLORS.grid
      for (let s = Math.ceil(t - past); s <= t + ahead; s++) {
        const x = Math.round(xOf(s)) + 0.5
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }

      {
        const x = Math.round(xOf(t)) + 0.5
        ctx.strokeStyle = COLORS.now
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }

      // The singer: a faint band to aim for under a solid cyan line, dimmer for what is still to come.
      if (reference) {
        const singerLine = reference(t - past - 1, t + ahead + 1)
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        // One path per run of the same colour, so translucent strokes have no overlaps.
        const drawSinger = (width: number, colour: (ahead: boolean, midi: number) => string) => {
          ctx.lineWidth = width
          let open: string | null = null
          let prevRef: Sample | null = null
          const flush = () => {
            if (open) ctx.stroke()
            open = null
          }
          for (const s of singerLine) {
            const joined = s.midi !== null && prevRef?.midi != null && s.t - prevRef.t < MAX_GAP
            if (!joined) flush()
            else {
              const c = colour(s.t > t, s.midi!)
              if (c !== open) {
                flush()
                ctx.strokeStyle = c
                ctx.beginPath()
                ctx.moveTo(xOf(prevRef!.t), midiToY(prevRef!.midi!, shown, h))
                open = c
              }
              ctx.lineTo(xOf(s.t), midiToY(s.midi!, shown, h))
            }
            prevRef = s
          }
          flush()
        }
        // The band marks the singer whatever the colours, so the two lines never look alike.
        drawSinger(Math.max(6, Math.min(laneH * 0.8, 10)), () => COLORS.singerBand)
        drawSinger(Math.max(1, lineWidth), (ahead, midi) => {
          if (!accuracyColours) return ahead ? COLORS.singerAhead : COLORS.singer
          const grade = gradeOf(midi)
          return ahead ? COLORS[`${grade}Ahead`] : COLORS[grade]
        })
      }

      // Pitch trace, coloured per segment by how far it is from the note.
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = lineWidth
      // A crisp line with no glow or end dot shows exactly where the pitch sits.
      // One stroke per run of same-coloured segments keeps a minute of history cheap.
      let prev: Sample | null = null
      let colour: string | null = null
      const flush = () => {
        if (colour) ctx.stroke()
        colour = null
      }
      for (const s of list) {
        if (s.t < t - past - 1) continue
        if (s.midi !== null && prev?.midi != null && s.t - prev.t < MAX_GAP) {
          const c = colorOf(s)
          const x = xOf(s.t)
          const y = midiToY(s.midi, shown, h)
          if (c !== colour) {
            flush()
            colour = c
            ctx.strokeStyle = c
            ctx.beginPath()
            ctx.moveTo(xOf(prev.t), midiToY(prev.midi, shown, h))
          }
          ctx.lineTo(x, y)
        } else {
          flush()
        }
        prev = s
      }
      flush()

      // Paint the scale over any trace extending beyond the visible window.
      ctx.fillStyle = COLORS.gutter
      const labelX = classic ? GUTTER - 8 : plotRight + GUTTER / 2
      ctx.fillRect(classic ? 0 : plotRight, 0, GUTTER, h)
      ctx.textAlign = classic ? 'right' : 'center'
      ctx.textBaseline = 'middle'
      const fontSize = Math.max(9, Math.min(13, laneH * 0.62))
      for (let m = Math.floor(shown.low) - 1; m <= Math.ceil(shown.high) + 1; m++) {
        const y = midiToY(m, shown, h)
        if (y < -laneH || y > h + laneH) continue
        const note = noteFromMidi(m)
        const black = isBlackKey(m)
        const highlighted = m === active || m === singerNote
        if (black && laneH < 12 && !highlighted) continue
        const bold = highlighted || m === target || note.name === 'C'
        ctx.font = `${bold ? 700 : 500} ${black && !highlighted ? fontSize - 1 : fontSize}px system-ui, sans-serif`
        if (highlighted) {
          ctx.fillStyle = m === singerNote ? COLORS.singer : micLabel
          ctx.fillRect(plotRight, y - laneH / 2, GUTTER, laneH)
          if (m === active && m === singerNote) {
            ctx.fillStyle = COLORS.you
            ctx.fillRect(plotRight, y - laneH / 2, 5, laneH)
          }
          ctx.fillStyle = COLORS.bg
        } else {
          ctx.fillStyle = m === target ? COLORS.targetLine : black ? COLORS.labelMuted : COLORS.label
        }
        ctx.fillText(note.label, labelX, y)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [samples])

  const pick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const midi = Math.round(yToMidi(e.clientY - rect.top, props.current.range, rect.height))
    onPick(Math.max(0, Math.min(127, midi)))
  }

  const label = `Pitch roll from ${noteFromMidi(range.low, a4).label} to ${noteFromMidi(range.high, a4).label}. Tap a note lane to hear it and set it as your target.`
  return <canvas ref={canvasRef} className="roll" onPointerDown={pick} role="img" aria-label={label} />
}

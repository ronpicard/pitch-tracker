// Pure geometry and scoring for the piano-roll view, kept free of the DOM so
// it can be unit tested.

export type Sample = {
  /** Seconds since tracking started. */
  t: number
  /** Fractional MIDI note, or null for silence. */
  midi: number | null
}

export type Range = { low: number; high: number }

export type RangePreset = { id: string; name: string; range: Range | null }

export const RANGE_PRESETS: readonly RangePreset[] = [
  { id: 'auto', name: 'Follow my voice', range: null },
  { id: 'bass', name: 'Bass · E2–E4', range: { low: 40, high: 64 } },
  { id: 'baritone', name: 'Baritone · G2–G4', range: { low: 43, high: 67 } },
  { id: 'tenor', name: 'Tenor · C3–C5', range: { low: 48, high: 72 } },
  { id: 'alto', name: 'Alto · F3–F5', range: { low: 53, high: 77 } },
  { id: 'soprano', name: 'Soprano · C4–C6', range: { low: 60, high: 84 } },
  { id: 'wide', name: 'Wide · C2–C6', range: { low: 36, high: 84 } },
]

/** Octaves you can choose to see when following the voice. */
export const OCTAVE_CHOICES = [1.5, 2, 3, 4] as const
export const DEFAULT_OCTAVES = 4

/** Semitones visible when following the voice, by default. */
export const AUTO_SPAN = DEFAULT_OCTAVES * 12

/** Pitch-line widths in CSS pixels. */
export const LINE_WIDTHS = { thin: 1, medium: 2, thick: 3.5 } as const
export type LineWidth = keyof typeof LINE_WIDTHS

export function parseOctaves(value: string | null): number {
  const n = Number(value)
  return (OCTAVE_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_OCTAVES
}

/** Seconds of history the roll can show. */
export const WINDOWS = [20, 40, 60] as const
export const DEFAULT_WINDOW = 60

/** A saved time window, or the default when it is missing or no longer offered. */
export function parseWindow(value: string | null): number {
  const n = Number(value)
  return (WINDOWS as readonly number[]).includes(n) ? n : DEFAULT_WINDOW
}

export function parseLineWidth(value: string | null): LineWidth {
  return value !== null && Object.hasOwn(LINE_WIDTHS, value) ? (value as LineWidth) : 'thin'
}

export function findPreset(id: string | null): RangePreset {
  return RANGE_PRESETS.find((p) => p.id === id) ?? RANGE_PRESETS[0]!
}

/** Lane centres sit on whole MIDI numbers; half a lane of padding at each edge. */
export function midiToY(midi: number, range: Range, height: number): number {
  const lanes = range.high - range.low + 1
  return height - ((midi - range.low + 0.5) / lanes) * height
}

export function yToMidi(y: number, range: Range, height: number): number {
  const lanes = range.high - range.low + 1
  return range.low - 0.5 + ((height - y) / height) * lanes
}

/** Grow or shrink a range to `span` semitones around its middle, kept on the piano. */
export function resizeRange(current: Range, span: number): Range {
  const middle = (current.low + current.high) / 2
  const low = Math.max(12, Math.min(108 - span, Math.round(middle - span / 2)))
  return { low, high: low + span }
}

/**
 * Ease the auto-follow window toward the recent pitch so the roll recentres
 * when you leave it, but doesn't jitter while you hold a note.
 */
export function followRange(current: Range, midi: number | null, span = AUTO_SPAN): Range {
  if (midi === null) return current
  const margin = 3
  let low = current.low
  if (midi < current.low + margin) low = Math.floor(midi - margin)
  else if (midi > current.high - margin) low = Math.ceil(midi + margin) - span
  low = Math.max(12, Math.min(108 - span, low))
  return { low, high: low + span }
}

export type Accuracy = 'good' | 'ok' | 'off'

export function accuracy(cents: number): Accuracy {
  const off = Math.abs(cents)
  return off <= 10 ? 'good' : off <= 25 ? 'ok' : 'off'
}

/** Cents from the nearest semitone, or from `target` when one is set. */
export function centsOff(midi: number, target: number | null): number {
  return (midi - (target ?? Math.round(midi))) * 100
}

export type Stats = {
  /** Share of voiced time within ±10 cents, 0..1, or null with no voice. */
  onPitch: number | null
  /** Average absolute cents off over voiced samples. */
  meanCents: number | null
}

/** Look this far either side of a moment to judge how fast the pitch is moving. Long enough to average out vibrato. */
export const STEADY_SPAN = 0.12
/** Pitch speed (semitones per second) at which a moment counts half. */
export const STEADY_SPEED = 3

/** Weight 0..1 of a moment in the score: 1 on a held note, near 0 in a fast run or a slide between notes. */
export function speedWeight(semitonesPerSecond: number): number {
  return 1 / (1 + (semitonesPerSecond / STEADY_SPEED) ** 2)
}

/**
 * How steady the voiced line is around samples[i], as a speedWeight: the
 * pitch change across ±STEADY_SPAN of the same phrase. A sample with no
 * voiced neighbours counts fully.
 */
export function steadiness(samples: readonly Sample[], i: number): number {
  const s = samples[i]
  if (!s || s.midi === null) return 0
  let lo = i
  let hi = i
  while (lo > 0 && samples[lo - 1]!.midi !== null && s.t - samples[lo - 1]!.t <= STEADY_SPAN) lo--
  while (hi < samples.length - 1 && samples[hi + 1]!.midi !== null && samples[hi + 1]!.t - s.t <= STEADY_SPAN) hi++
  const dt = samples[hi]!.t - samples[lo]!.t
  if (dt <= 0) return 1
  return speedWeight(Math.abs(samples[hi]!.midi! - samples[lo]!.midi!) / dt)
}

/**
 * On-pitch share and average cents over the window, with each moment weighted
 * by how steady your pitch is: the notes you land on and hold decide the
 * score, while runs, riffs, and slides between notes barely move it.
 */
export function scoreWindow(samples: readonly Sample[], from: number, target: number | null): Stats {
  let weights = 0
  let good = 0
  let total = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    if (s.t < from || s.midi === null) continue
    const w = steadiness(samples, i)
    const off = Math.abs(centsOff(s.midi, target))
    weights += w
    total += w * off
    if (off <= 10) good += w
  }
  return weights > 0 ? { onPitch: good / weights, meanCents: total / weights } : { onPitch: null, meanCents: null }
}

/** Drop samples older than `keepSeconds` before `now`, in place. */
export function trim(samples: Sample[], now: number, keepSeconds: number): void {
  let cut = 0
  while (cut < samples.length && samples[cut]!.t < now - keepSeconds) cut++
  if (cut) samples.splice(0, cut)
}

/** Where now sits across the roll: the past fills the left half, what is coming the right. */
export const NOW_AT = 0.5

/**
 * Horizontal time axis: `windowSeconds` across the plot, with now at NOW_AT.
 * Returns the seconds of past and future in view and time → x.
 */
export function timeAxis(now: number, windowSeconds: number, left: number, right: number) {
  const plotW = right - left
  const past = windowSeconds * NOW_AT
  const ahead = windowSeconds - past
  const xOf = (time: number) => left + plotW * NOW_AT + ((time - now) / windowSeconds) * plotW
  return { past, ahead, xOf }
}

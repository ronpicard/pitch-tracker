import { describe, expect, it } from 'vitest'
import { aWeight, fft, MelodyAnalyzer, MelodyTracker, richness } from './melody'

const RATE = 48000
const SIZE = 4096
const HOP = 960 // 20 ms

const cents = (a: number, b: number) => 1200 * Math.log2(a / b)

/** Sum of harmonics with per-harmonic amplitudes, frequency may vary per sample. */
function tone(out: Float32Array, freqAt: (t: number) => number, amps: number[], gain: number, phase0 = 0, envelope?: (t: number) => number) {
  let phase = phase0
  for (let i = 0; i < out.length; i++) {
    phase += (2 * Math.PI * freqAt(i / RATE)) / RATE
    let v = 0
    for (let h = 0; h < amps.length; h++) v += amps[h]! * Math.sin((h + 1) * phase)
    out[i]! += gain * v * (envelope ? envelope(i / RATE) : 1)
  }
}

/** Kick, snare, and hi-hat on a steady beat, with a fixed seed so the noise repeats. */
function drums(out: Float32Array, gain: number) {
  let seed = 1
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    const beat = t % 0.5
    const offbeat = (t + 0.25) % 0.5
    const kick = Math.exp(-beat * 25) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-beat * 40)) * beat)
    const snare = Math.floor(t / 0.5) % 2 ? Math.exp(-beat * 18) * noise() : 0
    const hat = Math.exp(-offbeat * 60) * noise() * 0.5
    out[i]! += gain * (1.2 * kick + snare + hat)
  }
}

// A sung vowel: strong low harmonics with a formant bump around 2-3 kHz.
const VOICE = [1, 0.8, 0.6, 0.5, 0.35, 0.25, 0.2, 0.15, 0.12, 0.1, 0.08, 0.06]
// Bass guitar: loud fundamental and second harmonic.
const BASS = [1, 0.7, 0.35, 0.2, 0.1]
// Electric piano / pad.
const KEYS = [1, 0.4, 0.2, 0.1]
// Acoustic piano: more harmonics, and each note dies away.
const PIANO = [1, 0.6, 0.45, 0.3, 0.25, 0.18, 0.12, 0.08]
// Strummed guitar: bright and harmonic-rich.
const GUITAR = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1]

/** A short melody with vibrato: one note per 400 ms. */
const MELODY = [57, 60, 62, 64, 62, 60, 67, 65, 64, 60] // A3..G4
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
const sungAt = (t: number) => hz(MELODY[Math.min(MELODY.length - 1, Math.floor(t / 0.4))]!) * 2 ** ((0.3 * Math.sin(2 * Math.PI * 5.5 * t)) / 12)

function track(left: Float32Array, right: Float32Array | undefined, expected: (t: number) => number | null) {
  const analyzer = new MelodyAnalyzer(SIZE, RATE)
  const tracker = new MelodyTracker()
  let hits = 0
  let frames = 0
  for (let end = SIZE; end <= left.length; end += HOP) {
    const frame = analyzer.analyze(left.subarray(end - SIZE, end), right?.subarray(end - SIZE, end))
    const found = tracker.step(frame)
    const t = (end - SIZE / 2) / RATE
    const want = expected(t)
    if (want === null || t < 0.2) continue
    frames++
    // Within half a semitone of what was sung at the window centre counts.
    if (found !== null && Math.abs(cents(found, want)) < 50) hits++
  }
  return hits / frames
}

describe('fft', () => {
  it('puts a sine in the right bin', () => {
    const re = new Float64Array(1024).map((_, i) => Math.sin((2 * Math.PI * 37 * i) / 1024))
    const im = new Float64Array(1024)
    fft(re, im)
    const mags = Array.from(re, (r, i) => Math.hypot(r, im[i]!)).slice(0, 512)
    expect(mags.indexOf(Math.max(...mags))).toBe(37)
    expect(mags[37]).toBeCloseTo(512, 6)
  })

  it('rejects sizes that are not powers of two', () => {
    expect(() => fft(new Float64Array(100), new Float64Array(100))).toThrow()
    expect(() => new MelodyAnalyzer(1000, RATE)).toThrow()
  })
})

describe('aWeight', () => {
  it('is about unity at 1 kHz and cuts the bass', () => {
    expect(20 * Math.log10(aWeight(1000))).toBeCloseTo(0, 0)
    expect(20 * Math.log10(aWeight(100))).toBeLessThan(-18)
  })
})

describe('MelodyAnalyzer + MelodyTracker', () => {
  it('follows a solo voice within a few cents', () => {
    const left = new Float32Array(RATE * 0.6)
    tone(left, () => 220, VOICE, 0.1)
    const analyzer = new MelodyAnalyzer(SIZE, RATE)
    const best = analyzer.analyze(left.subarray(left.length - SIZE)).candidates[0]!
    expect(Math.abs(cents(best.frequency, 220))).toBeLessThan(5)
  })

  it('finds the singer over bass and chords', () => {
    const seconds = MELODY.length * 0.4
    const mix = new Float32Array(RATE * seconds)
    tone(mix, sungAt, VOICE, 0.08)
    // Bass alternates A1 / F1 and is louder than the voice.
    tone(mix, (t) => hz(Math.floor(t / 0.8) % 2 ? 29 : 33), BASS, 0.14)
    // Sustained chord: C4 E4 G4 under the melody.
    for (const m of [48, 52, 55]) tone(mix, () => hz(m), KEYS, 0.03, m)
    expect(track(mix, undefined, sungAt)).toBeGreaterThan(0.85)
  })

  it('uses the stereo centre to ignore a hard-panned instrument', () => {
    const seconds = MELODY.length * 0.4
    const left = new Float32Array(RATE * seconds)
    const right = new Float32Array(RATE * seconds)
    tone(left, sungAt, VOICE, 0.06)
    tone(right, sungAt, VOICE, 0.06)
    // A lead guitar line on the left only, louder than the singer.
    const guitarAt = (t: number) => hz([69, 71, 72, 74][Math.floor(t / 0.6) % 4]!)
    tone(left, guitarAt, VOICE, 0.12, 1)
    expect(track(left, right, sungAt)).toBeGreaterThan(0.85)
  })

  it('keeps the singer when a louder keyboard plays its own melody', () => {
    const mix = new Float32Array(RATE * MELODY.length * 0.4)
    tone(mix, sungAt, VOICE, 0.06)
    tone(mix, (t) => hz([72, 74, 76, 79, 77, 76][Math.floor(t / 0.6) % 6]!), KEYS, 0.09, 2)
    expect(track(mix, undefined, sungAt)).toBeGreaterThan(0.85)
  })

  it('mostly keeps the singer over a louder piano line', () => {
    const mix = new Float32Array(RATE * MELODY.length * 0.4)
    tone(mix, sungAt, VOICE, 0.06)
    tone(mix, (t) => hz([64, 67, 69, 71, 72, 69][Math.floor(t / 0.6) % 6]!), PIANO, 0.1, 2, (t) => Math.exp(-(t % 0.6) * 3))
    expect(track(mix, undefined, sungAt)).toBeGreaterThan(0.7)
  })

  it('finds the singer in a full band: drums, bass, strummed guitar, and keys', () => {
    const mix = new Float32Array(RATE * MELODY.length * 0.4)
    tone(mix, sungAt, VOICE, 0.06)
    drums(mix, 0.2)
    tone(mix, (t) => hz(Math.floor(t / 0.8) % 2 ? 29 : 33), BASS, 0.12)
    for (const m of [52, 55, 59, 64]) tone(mix, () => hz(m), GUITAR, 0.025, m, (t) => Math.exp(-(t % 0.5) * 5))
    for (const m of [48, 52, 55]) tone(mix, () => hz(m), KEYS, 0.03, m)
    expect(track(mix, undefined, sungAt)).toBeGreaterThan(0.85)
  })

  it('reports silence between phrases', () => {
    const left = new Float32Array(RATE * 1)
    const analyzer = new MelodyAnalyzer(SIZE, RATE)
    const tracker = new MelodyTracker()
    const frame = analyzer.analyze(left.subarray(0, SIZE))
    expect(frame.candidates).toEqual([])
    expect(tracker.step(frame)).toBeNull()
  })
})

describe('richness', () => {
  const peaksOf = (f0: number, amps: number[]) => amps.map((a, i) => ({ frequency: f0 * (i + 1), magnitude: a }))

  it('scores a voice above a plain keyboard tone', () => {
    expect(richness(220, peaksOf(220, VOICE))).toBeGreaterThan(2 * richness(220, peaksOf(220, KEYS)))
  })

  it('marks the octave above a sung note down, since its odd harmonics sit between', () => {
    const peaks = peaksOf(220, VOICE)
    expect(richness(440, peaks)).toBeLessThan(richness(220, peaks))
  })
})

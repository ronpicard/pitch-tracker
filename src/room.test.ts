import { describe, expect, it } from 'vitest'
import { roomPhrase } from './room'
import { MelodyTrack, STEP } from './song'

describe('roomPhrase', () => {
  it('rebases the voiced phrase, retaining only silence between notes', () => {
    const track = new MelodyTrack()
    track.set(9.98, null)
    for (let frame = 0; frame < 11; frame++) {
      track.set(10 + frame * STEP, frame === 5 ? null : 60 + frame / 10)
    }
    track.set(10.22, null)

    const phrase = roomPhrase(track, 12)

    expect(phrase?.track.size).toBe(11)
    expect(phrase?.track.has(1.98)).toBe(false)
    expect(phrase?.track.at(2)).toBe(60)
    expect(phrase?.track.has(2.1)).toBe(true)
    expect(phrase?.track.at(2.1)).toBeNull()
    expect(phrase?.track.at(2.2)).toBe(61)
    expect(phrase?.track.has(2.22)).toBe(false)
    expect(phrase?.end).toBeCloseTo(3)
  })

  it('requires ten voiced frames within the last fifteen seconds', () => {
    const track = new MelodyTrack()
    for (let frame = 0; frame < 10; frame++) {
      track.set(4.8 + frame * STEP, 48)
    }
    for (let frame = 1; frame < 10; frame++) {
      track.set(5 + frame * STEP, 64)
    }
    track.set(20, null)
    track.set(20.02, 72)

    expect(roomPhrase(track, 20)).toBeNull()

    track.set(5, 62)
    const phrase = roomPhrase(track, 20)

    expect(phrase?.track.size).toBe(10)
    expect(phrase?.track.at(2)).toBe(62)
    expect(phrase?.end).toBeCloseTo(2.98)
  })
})

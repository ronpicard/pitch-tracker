import { describe, expect, it } from 'vitest'
import { DEFAULT_BALANCE, extensionFor, mixGains, parseBalance, pickMimeType, takeFileName } from './recorder'

describe('recording formats', () => {
  it('prefers Opus in WebM, then whatever the browser has', () => {
    expect(pickMimeType(() => true)).toBe('audio/webm;codecs=opus')
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4') // Safari
    expect(pickMimeType(() => false)).toBe('')
  })

  it('names downloads by date with a matching extension', () => {
    const date = new Date(2026, 10, 22, 15, 4, 9)
    expect(takeFileName(date, 'audio/webm;codecs=opus')).toBe('pitch-tracker-2026-11-22-150409.webm')
    expect(takeFileName(date, 'audio/mp4')).toBe('pitch-tracker-2026-11-22-150409.m4a')
    expect(extensionFor('audio/ogg;codecs=opus')).toBe('ogg')
  })
})

describe('recording mix', () => {
  it('lifts the quiet mic well above the song at an even balance', () => {
    const { voice, song } = mixGains(DEFAULT_BALANCE)
    // A mic without auto gain sits 15 to 20 dB under a song; the boost has to close that.
    expect(20 * Math.log10(voice / song)).toBeGreaterThan(20)
    expect(song).toBeLessThan(1)
  })

  it('fades one side out toward each end and keeps the other at full level', () => {
    const even = mixGains(0.5)
    expect(mixGains(0)).toEqual({ voice: even.voice, song: 0 })
    expect(mixGains(1)).toEqual({ voice: 0, song: even.song })
    expect(mixGains(0.25)).toEqual({ voice: even.voice, song: even.song / 2 })
    expect(mixGains(0.75)).toEqual({ voice: even.voice / 2, song: even.song })
  })

  it('treats out-of-range and unreadable balances safely', () => {
    expect(mixGains(-1)).toEqual(mixGains(0))
    expect(mixGains(2)).toEqual(mixGains(1))
    expect(mixGains(NaN)).toEqual(mixGains(DEFAULT_BALANCE))
    expect(parseBalance('0.3')).toBe(0.3)
    expect(parseBalance(null)).toBe(DEFAULT_BALANCE)
    expect(parseBalance('')).toBe(DEFAULT_BALANCE)
    expect(parseBalance('loud')).toBe(DEFAULT_BALANCE)
    expect(parseBalance('7')).toBe(DEFAULT_BALANCE)
  })
})

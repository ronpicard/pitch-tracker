import { describe, expect, it } from 'vitest'
import { extensionFor, pickMimeType, takeFileName } from './recorder'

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

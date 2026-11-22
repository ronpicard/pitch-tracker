import { beforeEach, describe, expect, it } from 'vitest'
import { load, migrateSettings, save, SETTINGS_VERSION } from './storage'

// A minimal in-memory localStorage for the node test environment.
beforeEach(() => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  }
  Object.defineProperty(globalThis, 'window', { value: { localStorage: storage }, configurable: true })
})

describe('migrateSettings', () => {
  it('drops settings that only held the old defaults so the new ones apply', () => {
    save('pt.mode', 'voice')
    save('pt.octaves', '3')
    save('pt.window', '40')
    migrateSettings()
    expect(load('pt.mode')).toBeNull()
    expect(load('pt.octaves')).toBeNull()
    expect(load('pt.window')).toBeNull()
    expect(load('pt.settings')).toBe(SETTINGS_VERSION)
  })

  it('keeps choices that differ from the old defaults', () => {
    save('pt.octaves', '2')
    save('pt.window', '20')
    migrateSettings()
    expect(load('pt.octaves')).toBe('2')
    expect(load('pt.window')).toBe('20')
  })

  it('runs only once, so a later choice of an old default sticks', () => {
    migrateSettings()
    save('pt.window', '40')
    migrateSettings()
    expect(load('pt.window')).toBe('40')
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { viewSetting, load, migrateSettings, save, SETTINGS_VERSION } from './storage'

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

it('initializes the practice view without changing existing preferences', () => {
  save('pt.settings', '2')
  save('pt.window', '40')
  save('pt.colours', '1')
  migrateSettings()
  expect(load('pt.window')).toBe('40')
  expect(load('pt.colours')).toBe('1')
  expect(viewSetting('pt.line')).toBe('medium')
  expect(viewSetting('pt.octaves')).toBe('2')
})

it('provides practice defaults without local storage', () => {
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked') } })
  expect(viewSetting('pt.window')).toBe('20')
  expect(viewSetting('pt.colours')).toBe('0')
  expect(viewSetting('pt.octaves')).toBe('2')
  expect(viewSetting('pt.line')).toBe('medium')
})

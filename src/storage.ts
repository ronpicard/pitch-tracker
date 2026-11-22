// localStorage can throw (private mode, blocked site data, sandboxed iframes),
// so settings are best-effort and the app works without them.

export function load(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Settings simply won't persist.
  }
}

export function remove(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Nothing to remove.
  }
}

/**
 * Settings that still hold an old default, as of each settings version. A
 * value someone chose on purpose is kept; one that only ever held the old
 * default is dropped so the new default applies.
 */
const OLD_DEFAULTS: Record<string, string> = { 'pt.octaves': '3', 'pt.window': '40' }
export const SETTINGS_VERSION = '2'

/** Run once per settings version, before any setting is read. */
export function migrateSettings(): void {
  if (load('pt.settings') === SETTINGS_VERSION) return
  // The mode is no longer remembered: the app always opens in Sing along.
  remove('pt.mode')
  for (const [key, old] of Object.entries(OLD_DEFAULTS)) if (load(key) === old) remove(key)
  save('pt.settings', SETTINGS_VERSION)
}

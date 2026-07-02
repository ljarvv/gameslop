/**
 * GAMESLOP STUDIO — BYOK key + preference storage.
 *
 * THE ONE RULE: a provider API key lives in THIS browser's localStorage and
 * NOWHERE else. It is never written to Supabase, never sent to a GameSlop
 * server, never logged. A Studio generation calls the provider directly from
 * the browser with the user's own key (see client.ts). Treat any change here
 * that would persist a key server-side as a security bug.
 */

const KEY_PREFIX = 'gameslop.studio.key.'
const PREFS_KEY = 'gameslop.studio.prefs'

/** Read the stored key for a provider id (empty string if none). */
export function getKey(providerId: string): string {
  try {
    return localStorage.getItem(KEY_PREFIX + providerId) ?? ''
  } catch {
    return ''
  }
}

/** Store (or, with an empty value, clear) a provider key — browser only. */
export function setKey(providerId: string, key: string): void {
  try {
    const k = key.trim()
    if (k) localStorage.setItem(KEY_PREFIX + providerId, k)
    else localStorage.removeItem(KEY_PREFIX + providerId)
  } catch {
    /* private mode / storage disabled — generation will just prompt for a key */
  }
}

export interface StudioPrefs {
  providerId: string
  model: string
  /** Only meaningful for the 'custom' provider; '' otherwise. */
  baseUrl: string
  /** True once the user has deliberately chosen a model — so we stop auto-upgrading it to the
   *  newest flagship on load. Absent/false ⇒ the stored model is just an auto-pick and the app
   *  should re-default to the best available. */
  modelPinned?: boolean
}

export function getPrefs(): StudioPrefs | null {
  try {
    const s = localStorage.getItem(PREFS_KEY)
    return s ? (JSON.parse(s) as StudioPrefs) : null
  } catch {
    return null
  }
}

export function setPrefs(prefs: StudioPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* non-fatal */
  }
}

/**
 * Local saved-progress store for games.
 *
 * A sandboxed game runs on an opaque "null" origin, where localStorage/IndexedDB
 * throw — so a game can't persist its own high scores or progress. Instead its
 * injected localStorage shim (see buildGameDoc in lib/sandbox.ts) posts changes to
 * the parent (gameslop.io), and we store them HERE, in this browser, keyed by game
 * id. Local only: no account, no server, works for guests. Cross-device saves
 * (logged-in users) can later mirror these writes to Supabase using the same hook.
 *
 * The PARENT owns the storage key (always derived from the game id), so one game
 * can never read or clobber another game's save, and we cap size so a game can't
 * exhaust the origin's storage quota.
 */

const PREFIX = 'gameslop:save:'
/** Max serialized save per game. Generous for scores/slots; stops storage abuse. */
const MAX_SAVE_CHARS = 256 * 1024

/** Read a game's saved key→value map from this browser. {} if none/unreadable. */
export function readGameSave(gameId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(PREFIX + gameId)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Persist a game's save (the full key→value map the game's shim flushed). Validates
 * shape (string→string), enforces the size cap, and is best-effort — a full or
 * disabled localStorage (e.g. private mode) silently no-ops rather than throwing.
 */
export function writeGameSave(gameId: string, data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (typeof k === 'string' && typeof v === 'string') clean[k] = v
  }
  let json: string
  try {
    json = JSON.stringify(clean)
  } catch {
    return
  }
  // Refuse oversize writes so one game can't fill the user's storage for our origin.
  if (json.length > MAX_SAVE_CHARS) return
  try {
    localStorage.setItem(PREFIX + gameId, json)
  } catch {
    // Storage full or unavailable — saving is best-effort, never fatal.
  }
}

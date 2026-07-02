/**
 * GAMESLOP STUDIO — local version history (rollback).
 *
 * Every successful generation snapshots the game's full HTML so a creator can restore an
 * earlier version ("undo that last change"). Stored in localStorage keyed by project (or
 * 'local' for anonymous work), NOT the DB — it's a per-browser undo stack, deliberately
 * lightweight so it needs no migration. The synced `studio_projects.code` column stays the
 * cross-device source of truth; this is just the local time machine. Bounded by count AND
 * total bytes so a big game can never blow the storage quota.
 */

export interface Snapshot {
  at: number
  code: string
}

const PREFIX = 'gameslop.studio.snaps.'
const MAX_SNAPS = 12
const MAX_BYTES = 3_000_000

function keyFor(projectId: string | null): string {
  return PREFIX + (projectId ?? 'local')
}

function read(projectId: string | null): Snapshot[] {
  try {
    const s = localStorage.getItem(keyFor(projectId))
    if (!s) return []
    const a = JSON.parse(s)
    return Array.isArray(a) ? (a as Snapshot[]) : []
  } catch {
    return []
  }
}

function write(projectId: string | null, snaps: Snapshot[]) {
  try {
    localStorage.setItem(keyFor(projectId), JSON.stringify(snaps))
  } catch {
    // Over quota — keep only the few newest and retry once; give up silently after that.
    try {
      localStorage.setItem(keyFor(projectId), JSON.stringify(snaps.slice(-4)))
    } catch {
      /* ignore */
    }
  }
}

/** Record a version. Keeps the last MAX_SNAPS, then drops oldest until under MAX_BYTES
 *  (always keeping at least the newest, even if it alone exceeds the budget). */
export function pushSnapshot(projectId: string | null, at: number, code: string) {
  if (!code) return
  let snaps = read(projectId).filter((s) => s.at !== at)
  snaps.push({ at, code })
  snaps = snaps.slice(-MAX_SNAPS)
  let bytes = snaps.reduce((n, s) => n + s.code.length, 0)
  while (snaps.length > 1 && bytes > MAX_BYTES) {
    bytes -= snaps[0].code.length
    snaps = snaps.slice(1)
  }
  write(projectId, snaps)
}

/** The code stored for a given patch timestamp, or null if it isn't on this device. */
export function getSnapshot(projectId: string | null, at: number): string | null {
  return read(projectId).find((s) => s.at === at)?.code ?? null
}

/** The patch timestamps that have a restorable snapshot here (gates the Restore button). */
export function snapshotAts(projectId: string | null): Set<number> {
  return new Set(read(projectId).map((s) => s.at))
}

export function clearSnapshots(projectId: string | null) {
  try {
    localStorage.removeItem(keyFor(projectId))
  } catch {
    /* ignore */
  }
}

/** Move the anonymous 'local' undo stack onto a real project id — called when a guest's work
 *  promotes to a saved project at login, so the version history survives the transition. */
export function migrateLocalSnapshots(projectId: string) {
  const local = read(null)
  if (!local.length) return
  write(projectId, local)
  clearSnapshots(null)
}

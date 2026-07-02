// Session-lived feed memory. Keeps a homepage feed's loaded items, the viewer's interaction
// state, and the scroll position so toggling Games<->Creators — or drilling into a game/profile
// and coming back — restores the exact view instead of refetching from the top. Lives at module
// scope so it survives component unmount/remount (the section toggle removes a feed from the DOM;
// route navigation unmounts Home entirely). It intentionally DIES on a full page reload (F5) —
// that's the natural "give me a genuinely fresh feed" boundary.
//
// Two pieces of memory, kept separate on purpose:
//  - SNAPSHOTS, keyed by section+sort+timeframe → the heavy, perishable view (items + scrollY).
//  - FILTERS, keyed by section → the viewer's last sort/timeframe, so reopening a section after a
//    full unmount returns to the same filter (not the default). Filters aren't identity- or
//    content-sensitive, so they outlive a snapshot invalidation.
//
// Freshness is handled by the consumers, not here: changing sort fetches fresh; a snapshot older
// than the TTL restores instantly but triggers a quiet background refetch; serving a game and
// signing in/out call invalidateFeedSnapshots(). See Home.tsx / CreatorLeaderboard.tsx.

import type { SortKey, TimeKey } from './types'

/** Restore instantly from any snapshot; refetch quietly in the background if it's older than this. */
const TTL_MS = 4 * 60 * 1000
/** Bound the snapshot store (LRU by insertion order) so it can't grow without limit. The
 *  same store now backs the two homepage feeds AND per-page snapshots (profile:<handle>,
 *  game:<slug>) — keyed by distinct prefixes. Kept roomy so a deep browse (many distinct
 *  game/profile pages without returning home) doesn't evict the few feed snapshots that
 *  hold the homepage's loaded cards + scroll position. */
const MAX_SNAPSHOTS = 32

export interface FeedSnapshot<T = unknown> {
  /** The feed's restorable payload — shape is the consumer's (e.g. { items, mine }). */
  data: T
  /** window.scrollY when the feed was last left. */
  scrollY: number
  /** Date.now() at save time, for staleness. */
  savedAt: number
}

const snapshots = new Map<string, FeedSnapshot>()
const filters = new Map<string, { sort: SortKey; timeframe: TimeKey }>()

/** Snapshot key: a feed view is uniquely the section + its active sort + timeframe. */
export function feedKey(section: string, sort: string, timeframe: string): string {
  return `${section}:${sort}:${timeframe}`
}

/** Snapshot key for a whole PAGE keyed by an identity + the current viewer — e.g.
 *  pageKey('profile', handle, user?.id) → 'profile:luke:<uid>'. The viewer id is baked
 *  in (and also re-checked on read) because a page's payload carries per-viewer state
 *  (the viewer's votes/favorites, owner-only drafts) that's wrong for a different user.
 *  invalidateFeedSnapshots() clears these alongside the feeds on serve / sign-in-out. */
export function pageKey(prefix: string, id: string, viewerId: string | null | undefined): string {
  return `${prefix}:${id}:${viewerId ?? 'guest'}`
}

export function readFeedSnapshot<T>(key: string): FeedSnapshot<T> | undefined {
  return snapshots.get(key) as FeedSnapshot<T> | undefined
}

export function writeFeedSnapshot<T>(key: string, snap: FeedSnapshot<T>): void {
  // Re-insert at the end (most-recently-used) and evict the oldest beyond the cap.
  snapshots.delete(key)
  snapshots.set(key, snap)
  while (snapshots.size > MAX_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value
    if (oldest === undefined) break
    snapshots.delete(oldest)
  }
}

export function isFeedSnapshotStale(snap: FeedSnapshot): boolean {
  return Date.now() - snap.savedAt > TTL_MS
}

export function readFeedFilters(section: string): { sort: SortKey; timeframe: TimeKey } | undefined {
  return filters.get(section)
}

export function writeFeedFilters(section: string, sort: SortKey, timeframe: TimeKey): void {
  filters.set(section, { sort, timeframe })
}

/** Drop all cached view data — the feed's CONTENTS may have changed underneath it (a game was
 *  served) or its per-viewer interaction state is now wrong (sign in/out). Keeps FILTERS, which
 *  are just the viewer's sort preference and stay valid across both. The next visit refetches. */
export function invalidateFeedSnapshots(): void {
  snapshots.clear()
}

/** Drop one page's snapshots across ALL viewers (e.g. 'game', slug) — for targeted content
 *  changes like Studio updating a draft's code, where nuking every feed cache is overkill
 *  but the stale page would silently play the old version until the TTL. */
export function invalidatePageSnapshot(prefix: string, id: string): void {
  const head = `${prefix}:${id}:`
  for (const key of [...snapshots.keys()]) {
    if (key.startsWith(head)) snapshots.delete(key)
  }
}

// Tracks which earned achievements / unlocked sloplings the user has already been
// congratulated for, so each unlock celebration fires once and never re-fires.
//
// Each ledger is a localStorage set of CODES, keyed per user + namespace. The first
// time we ever see a given user (no ledger yet) we SEED it silently with everything
// currently unlocked and celebrate nothing — so shipping the feature (or a user's
// first load on a new device) never blasts them with their whole back-catalogue.
// Only unlocks earned *after* the ledger exists celebrate. Achievements and sloplings
// use separate namespaces so they dedupe independently.

const keyFor = (ns: 'ach' | 'slop', userId: string) => `gameslop:${ns}-seen:${userId}`

function read(storageKey: string): string[] | null {
  try {
    const raw = localStorage.getItem(storageKey)
    return raw ? (JSON.parse(raw) as string[]) : null
  } catch {
    return null
  }
}

function write(storageKey: string, codes: string[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(codes))
  } catch {
    /* private mode / quota — celebrations just won't dedupe; harmless */
  }
}

/**
 * Reconcile an unlocked set against its ledger and return the codes worth
 * celebrating. `justGranted` are items THIS very load just unlocked — they ALWAYS
 * celebrate, even on a first run, so a fresh unlock is never swallowed by first-run
 * seeding. The ledger only suppresses the existing back-catalogue. Returns [] when
 * nothing is new. Updates the ledger to the current unlocked set.
 */
function reconcile(storageKey: string, unlockedCodes: string[], justGranted: string[]): string[] {
  const stored = read(storageKey)
  if (stored === null) {
    write(storageKey, unlockedCodes) // first run — seed the back-catalogue silently…
    return [...justGranted] // …but still celebrate what THIS load just granted
  }
  const seen = new Set(stored)
  const fresh = new Set(unlockedCodes.filter((c) => !seen.has(c)))
  for (const c of justGranted) fresh.add(c) // defensive: never miss a fresh grant
  if (fresh.size) write(storageKey, Array.from(new Set([...stored, ...unlockedCodes])))
  return Array.from(fresh)
}

/** Achievement-unlock ledger (key `gameslop:ach-seen:<userId>`). */
export function reconcileSeen(
  userId: string,
  earnedCodes: string[],
  justGranted: string[] = [],
): string[] {
  return reconcile(keyFor('ach', userId), earnedCodes, justGranted)
}

/** Slopling-unlock ledger (key `gameslop:slop-seen:<userId>`) — independent of the
 *  achievement one so the two dedupe separately. */
export function reconcileSeenSloplings(
  userId: string,
  unlockedCodes: string[],
  justGranted: string[] = [],
): string[] {
  return reconcile(keyFor('slop', userId), unlockedCodes, justGranted)
}

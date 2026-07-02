import { RARITY_LABELS } from './creators'

/**
 * Sloplings — the collectible pet-mascot system, structured as a PARALLEL to the
 * achievement/trophy stack (catalog + unlocked-state + featured/"pin" + rarity).
 *
 * STUB for now: there is no real collection, art, unlock logic, or DB. This file is
 * a placeholder CATALOG (a single owned "house" slopling + locked mystery slots
 * across the rarity ladder) so the pen + popups are fully clickable and real-feeling.
 * When the feature is real this moves to DB tables (`sloplings` / `user_sloplings`,
 * mirroring `achievements` / `user_achievements`) with a grant layer tied to
 * achievements/the 5-tier rarity ladder, and `featured` persisted on the profile.
 */
export interface Slopling {
  /** Stable id (DB primary key later). */
  code: string
  name: string
  flavor: string
  /** 1–5, same ladder as achievements (drives the rarity halo colour). */
  rarity: 1 | 2 | 3 | 4 | 5
  /** Earned-achievement count that unlocks this slopling (0 = the free starter). */
  unlockAt: number
  /** How it's earned — shown on the locked card. The catalog value is a fallback;
   *  sloplingsForEarned swaps in a live "Unlocks at N · X/N" progress hint. */
  unlockHint: string
  /** Whether THIS user has it — DERIVED from unlockAt vs their earned count via
   *  sloplingsForEarned; the catalog literal is just the zero-achievements baseline. */
  unlocked: boolean
  /** Sprite id for when distinct art exists; all share the idle sprite for now. */
  spriteKey?: string
}

/** You feature exactly ONE slopling in your pen (vs up to 3 pinned trophies).
 *  Forward-looking marker only: single-select is currently implicit in the scalar
 *  `featuredCode` state, so nothing reads this yet — it becomes load-bearing when
 *  real persistence/selection lands. */
export const MAX_FEATURED = 1

// The catalog. The first three are REAL sloplings with their own art (house +
// the two rare ones, chef & wizard); the rest are still locked mystery slots so
// the grid keeps shape up the rarity ladder. Add a new one by giving it a sprite
// (src/assets/slopling/slopling-<spriteKey>@<C>x<R>.png) and a spriteKey here.
export const SLOPLING_CATALOG: Slopling[] = [
  {
    code: 'house',
    name: 'House Slopling',
    rarity: 1,
    unlockAt: 0,
    unlocked: true,
    unlockHint: '',
    spriteKey: 'idle',
    flavor: 'Comes with the kitchen. Every cook starts with this little guy.',
  },
  {
    code: 'chef',
    name: 'Chef Slopling',
    rarity: 2,
    unlockAt: 5,
    unlocked: false,
    unlockHint: 'Unlocks at 5 achievements.',
    spriteKey: 'chef',
    flavor: 'Earned its toque in the back kitchen. Ladles out slop like it knows exactly what it’s doing.',
  },
  {
    code: 'wizard',
    name: 'Wizard Slopling',
    rarity: 2,
    unlockAt: 15,
    unlocked: false,
    unlockHint: 'Unlocks at 15 achievements.',
    spriteKey: 'wizard',
    // Rendered at the normal size like the others. Its body reads a touch small because
    // its big purple aura fills the frame — that's intentional/accepted (scaling it up
    // dropped its baseline + grew the pen case, so we keep it at the standard size).
    flavor: 'Traded the ladle for a staff. Swears the slop is enchanted — that’s just what the purple smoke does.',
  },
  {
    code: 'mystery_epic',
    name: '???',
    rarity: 3,
    unlockAt: 30,
    unlocked: false,
    unlockHint: 'Unlocks at 30 achievements.',
    flavor: 'Something a little cursed is brewing back there.',
  },
  {
    code: 'mystery_legendary',
    name: '???',
    rarity: 4,
    unlockAt: 50,
    unlocked: false,
    unlockHint: 'Unlocks at 50 achievements.',
    flavor: 'A legendary slopling — rumoured, but never served.',
  },
  {
    code: 'mystery_mythic',
    name: '???',
    rarity: 5,
    unlockAt: 75,
    unlocked: false,
    unlockHint: 'Unlocks at 75 achievements.',
    flavor: 'The rarest slop of all. Does it even exist?',
  },
]

/** Rarity 1–5 → halo tier 0–4 (mirrors achievements' haloTier so colours match). */
export const sloplingTier = (s: Slopling): 0 | 1 | 2 | 3 | 4 =>
  Math.max(0, Math.min(4, s.rarity - 1)) as 0 | 1 | 2 | 3 | 4

export const sloplingRarityLabel = (s: Slopling): string => RARITY_LABELS[sloplingTier(s)]

export const unlockedSloplings = (cat: Slopling[] = SLOPLING_CATALOG): Slopling[] =>
  cat.filter((s) => s.unlocked)

/**
 * Derive a user's catalog from how many achievements they've earned: a slopling is
 * unlocked once `earnedCount >= unlockAt`. Locked entries get a live "X/N" progress
 * hint. House (unlockAt 0) is always unlocked — the free starter. This is the single
 * source of truth for slopling unlock state (the static `unlocked` flags are just a
 * zero-achievements baseline). Ladder: house 0, then 5 · 15 · 30 · 50 · 75.
 */
export const sloplingsForEarned = (
  earnedCount: number,
  cat: Slopling[] = SLOPLING_CATALOG,
): Slopling[] =>
  cat.map((s) => {
    const unlocked = earnedCount >= s.unlockAt
    return unlocked
      ? { ...s, unlocked }
      : {
          ...s,
          unlocked,
          unlockHint: `Unlocks at ${s.unlockAt} achievements · ${Math.min(earnedCount, s.unlockAt)}/${s.unlockAt}`,
        }
  })

/** The slopling shown in the pen when the user hasn't featured one: their best
 *  (rarest) unlocked slopling. The catalog is unlock-ascending, so the LAST unlocked
 *  is the rarest earned; falls back to the first entry (house). */
export const defaultFeatured = (cat: Slopling[] = SLOPLING_CATALOG): Slopling =>
  unlockedSloplings(cat).at(-1) ?? cat[0]

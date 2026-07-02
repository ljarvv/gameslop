import { supabase } from './supabase'
import type {
  Achievement,
  BoardLeaders,
  CreatorRow,
  CreatorSort,
  TimeKey,
  UserAchievement,
  UserMetrics,
} from './types'

/** Max trophies a user can pin to their case (mirrors the SQL guard). */
export const MAX_PINNED = 3

const nf = (n: number) => Math.round(n).toLocaleString('en-US')

/** Emoji per achievement code (display only; the catalog lives in the DB). */
export const ACHIEVEMENT_EMOJI: Record<string, string> = {
  // Serving (c_games)
  first_serve: '🍳', seasoned_slopper: '🧂', kitchen_menace: '🔥',
  prompt_alchemist: '🧪', slop_baron: '👑',
  // Reputation (c_best_score)
  certified_fresh: '🌱', crowd_favorite: '🎉', house_favorite: '⭐',
  actually_good: '💎', hall_of_slop: '🏆',
  // Plays (c_best_plays)
  first_bite: '▶️', sample_platter: '🍽️', click_magnet: '🧲', crowd_pleaser: '🎮',
  arcade_cabinet: '🕹️',
  // Playtime (c_total_playtime)
  time_nibble: '⏱️', time_sink: '🕯️', time_vampire: '🧛', productivity_killer: '🧠',
  night_gone: '🕳️',
  // Cursed (c_best_cursed)
  cursed_chef: '☠️', slightly_haunted: '🧟', lab_accident: '🧫', deeply_unwell: '🕷️',
  cursed_artifact: '🏺',
  // Combos (same-game triple-gate)
  house_special: '🥘', local_legend: '🎖️', beautiful_disaster: '💀',
  beloved_abomination: '👹', cursed_masterpiece: '🎭',
  // Leaderboard (c_best_rank)
  on_the_board: '📈', hot_slop: '🌶️', bronze_ladle: '🥉', silver_ladle: '🥈', top_of_slop: '🥇',
  // Discussion (c_best_comments)
  opening_remarks: '🗨️', comment_bait: '🎣', heated_thread: '💢',
  thread_starter: '🧵', discourse_generator: '🧨',
  // Cult classics (longevity grab-bag)
  sticky_slop: '🍯', why_still_playing: '🌀', sleeper_hit: '💤',
  cult_following: '🕯️', certified_classic: '🏛️',
  // Streaks (c_weeks_streak)
  back_in_kitchen: '🔁', weekly_special: '📆', regular_service: '📅',
  open_kitchen: '🗓️', kitchen_never_closes: '🕛',
  // Shares (c_best_shares)
  passed_around: '📤', word_of_mouth: '🗣️', group_chat_escapee: '🚀',
  making_rounds: '📨', gone_viral: '🦠',
  // Reign (c_throne_hours — endurance at #1)
  touched_crown: '🤴', warming_throne: '💺', held_throne: '🪑',
  long_live_slop: '🎺', slop_dynasty: '🏰',
  // Player: played / voted / cursed / commented (category keys stay patron_*)
  slop_taster: '👀', sampler_platter: '🥄', slop_connoisseur: '🧐',
  brain_rot_sommelier: '🫠', completionist: '💯',
  first_ballot: '🗳️', taste_maker: '😋', kingmaker: '🤝',
  ballot_stuffer: '📊', voice_of_people: '🔊',
  curse_curious: '👻', curse_detector: '🔮', curse_lord: '😈',
  curse_bringer: '👿', curse_sovereign: '🔱',
  first_heckle: '💬', peanut_gallery: '🍿', town_crier: '📣',
  comment_warlord: '⚔️', the_discourse: '🗯️',
  // Scouting
  talent_scout: '🕵️', early_prophet: '🔭',
}

export const emojiFor = (code: string): string => ACHIEVEMENT_EMOJI[code] ?? '🏅'

/** A category + its display header, grouped under a track. Order here is the
 *  order they render in. */
export interface CategoryMeta {
  key: string
  label: string
  emoji: string
}
export interface TrackMeta {
  key: 'creator' | 'player'
  label: string
  blurb: string
  categories: CategoryMeta[]
}

export const TRACKS: TrackMeta[] = [
  {
    key: 'creator',
    label: 'Creator',
    blurb: 'For serving slop people play, vote on, and curse.',
    categories: [
      { key: 'serving', label: 'Serving Slop', emoji: '🍳' },
      { key: 'votes', label: 'Reputation', emoji: '🌱' },
      { key: 'plays', label: 'Plays', emoji: '▶️' },
      { key: 'playtime', label: 'Playtime', emoji: '⏱️' },
      { key: 'cursed', label: 'Cursed Energy', emoji: '☠️' },
      { key: 'combo', label: 'Cursed Combos', emoji: '⭐' },
      { key: 'community', label: 'Discussion', emoji: '💬' },
      { key: 'cult', label: 'Cult Classics', emoji: '🕯️' },
      { key: 'shares', label: 'Shares', emoji: '📤' },
      { key: 'streak', label: 'Streaks', emoji: '🔁' },
      { key: 'leaderboard', label: 'Leaderboard', emoji: '📈' },
      { key: 'reign', label: 'Reign', emoji: '🪑' },
    ],
  },
  {
    key: 'player',
    label: 'Player',
    blurb: 'For playing, voting, cursing, and stirring the pot.',
    categories: [
      { key: 'patron_play', label: 'Games Played', emoji: '👀' },
      { key: 'patron_vote', label: 'Votes Cast', emoji: '🗳️' },
      { key: 'patron_curse', label: 'Curses Given', emoji: '👻' },
      { key: 'patron_comment', label: 'Comments', emoji: '💬' },
      { key: 'scout', label: 'Scouting', emoji: '🔭' },
    ],
  },
]

/** Metrics that are 0/1 flags — show "Unlocked / Locked", never a partial bar. */
const BINARY_METRICS = new Set([
  'c_combo_house', 'c_combo_local', 'c_combo_disaster',
  'c_combo_abomination', 'c_combo_masterpiece',
  'c_late_bloomer', 'p_scout', 'p_prophet',
])

/** The user's current value for an achievement's metric. */
export function metricValue(metrics: UserMetrics, ach: Achievement): number {
  return ach.metric ? Number(metrics[ach.metric] ?? 0) : 0
}

/** Bar fill 0..1 for one achievement given the user's metrics. */
export function progressFraction(metrics: UserMetrics, ach: Achievement): number {
  const cur = metricValue(metrics, ach)
  const tgt = ach.threshold ?? 1
  if (ach.category === 'leaderboard') return cur > 0 && cur <= tgt ? 1 : 0
  if (ach.metric && BINARY_METRICS.has(ach.metric)) return cur >= 1 ? 1 : 0
  if (tgt <= 0) return cur > 0 ? 1 : 0
  return Math.max(0, Math.min(1, cur / tgt))
}

/** Short "current / target" line under each row. Metric-specific units win;
 *  otherwise fall back to a per-category noun. */
export function progressLabel(metrics: UserMetrics, ach: Achievement): string {
  const cur = metricValue(metrics, ach)
  const tgt = ach.threshold ?? 1

  switch (ach.metric) {
    case 'c_total_playtime':
      return `${nf(cur / 3600)} / ${nf(tgt / 3600)} hrs`
    case 'c_best_avg_session':
      return `${(cur / 60).toFixed(1)} / ${nf(tgt / 60)} min avg`
    case 'c_best_rank':
      return cur >= 9999 || cur <= 0 ? `Reach top ${nf(tgt)}` : `Best rank #${nf(cur)}`
    case 'c_throne_hours':
      return `${nf(cur)} / ${nf(tgt)} hrs at #1`
    case 'c_weeks_streak':
      return `${nf(cur)} / ${nf(tgt)} weeks`
    case 'c_cult_following':
      return `${nf(cur)} / ${nf(tgt)} repeat players`
    case 'c_combo_house':
    case 'c_combo_local':
    case 'c_combo_disaster':
    case 'c_combo_abomination':
    case 'c_combo_masterpiece':
    case 'c_late_bloomer':
    case 'p_scout':
    case 'p_prophet':
      return cur >= 1 ? 'Unlocked' : 'Locked'
  }

  switch (ach.category) {
    case 'serving':
      return `${nf(cur)} / ${nf(tgt)} games`
    case 'votes':
      // Reputation = a single game's NET vote SCORE (c_best_score), distinct from
      // the creator "upvotes" tally on the board/profile. Keep the wording apart.
      return `+${nf(Math.max(0, cur))} / +${nf(tgt)} vote score`
    case 'plays':
      return `${nf(cur)} / ${nf(tgt)} plays`
    case 'cursed':
      return `${nf(cur)} / ${nf(tgt)} skulls`
    case 'community':
      return `${nf(cur)} / ${nf(tgt)} comments`
    case 'shares':
      return `${nf(cur)} / ${nf(tgt)} shares`
    case 'patron_play':
      return `${nf(cur)} / ${nf(tgt)} games`
    case 'patron_vote':
      return `${nf(cur)} / ${nf(tgt)} votes`
    case 'patron_curse':
      return `${nf(cur)} / ${nf(tgt)} skulls`
    case 'patron_comment':
      return `${nf(cur)} / ${nf(tgt)} comments`
    default:
      return `${nf(cur)} / ${nf(tgt)}`
  }
}

/** Prestige score for auto-filling an empty trophy case — bigger = flashier.
 *  Rarer trophies outweigh common ones; deeper rungs break ties. */
export const prestigeOf = (ach: Achievement): number =>
  Number(ach.rarity ?? 1) * 100 + ach.tier

/** Visual rarity tier (0–4) straight from the achievement's rarity (1–5):
 *  common → grey, rare → slop-green, epic → cursed-purple, legendary → gold,
 *  mythic → glowing red. Drives the trophy halo and the detail page. */
export function haloTier(ach: Achievement): 0 | 1 | 2 | 3 | 4 {
  const t = Math.round(Number(ach.rarity ?? 1)) - 1
  return Math.max(0, Math.min(4, t)) as 0 | 1 | 2 | 3 | 4
}

export const RARITY_LABELS = ['Common', 'Rare', 'Epic', 'Legendary', 'Mythic'] as const
export const rarityLabel = (ach: Achievement): string => RARITY_LABELS[haloTier(ach)]

export async function fetchCreatorLeaderboard(
  sort: CreatorSort,
  timeframe: TimeKey,
): Promise<CreatorRow[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_creator_board', {
    p_sort: sort,
    p_timeframe: timeframe,
  })
  if (error) {
    console.error('leaderboard error', error)
    return []
  }
  return (data as CreatorRow[] | null) ?? []
}

export async function fetchBoardLeaders(): Promise<BoardLeaders> {
  const empty: BoardLeaders = { top_creator: null, playtime_creator: null, cursed_creator: null }
  if (!supabase) return empty
  const { data } = await supabase.rpc('get_board_leaders')
  const row = (data as BoardLeaders[] | null)?.[0]
  return row ?? empty
}

/** Grant any newly-earned achievements for a user from real data (idempotent). */
export async function syncAchievements(userId: string): Promise<void> {
  if (!supabase) return
  await supabase.rpc('sync_achievements', { p_user: userId })
}

// The achievement CATALOG is global and effectively static (it only changes when a
// migration adds achievements). Fetch it once per session and hand back the cached
// list — every profile view was re-fetching the same rows. Dies on reload like any
// module state; an in-flight promise is shared so concurrent callers coalesce.
let achievementsCache: Achievement[] | null = null
let achievementsInFlight: Promise<Achievement[]> | null = null
export async function fetchAchievements(): Promise<Achievement[]> {
  if (!supabase) return []
  if (achievementsCache) return achievementsCache
  if (!achievementsInFlight) {
    const client = supabase
    achievementsInFlight = (async () => {
      const { data, error } = await client.from('achievements').select('*').order('code')
      achievementsInFlight = null
      // Only memoize a genuine success. supabase-js RESOLVES (never throws) with
      // { data: null, error } on failure — caching that as `[]` would stick for the
      // whole session (an empty array is truthy, so the guard above treats it as a hit)
      // and silently hide every trophy + swallow celebrations. On error, return [] WITHOUT
      // caching so the next call retries (the pre-memo code self-healed this way).
      if (error || !data) return []
      achievementsCache = data as Achievement[]
      return achievementsCache
    })()
  }
  return achievementsInFlight
}

/** A user's earned trophies, including which they've pinned to their case. */
export async function fetchUserAchievements(userId: string): Promise<UserAchievement[]> {
  if (!supabase) return []
  const { data } = await supabase
    .from('user_achievements')
    .select('achievement_id, pinned, earned_at')
    .eq('user_id', userId)
  return (data as UserAchievement[] | null) ?? []
}

/** Every measurable number for one user (drives all progress bars). */
export async function fetchUserMetrics(userId: string): Promise<UserMetrics> {
  if (!supabase) return {}
  const { data } = await supabase.rpc('get_user_metrics', { p_user: userId })
  const obj = (data as Record<string, number | string> | null) ?? {}
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, Number(v)]))
}

/** Pin/unpin one earned trophy on the caller's own case. Throws 'pin_limit'
 *  (surfaced from SQL) when trying to pin past MAX_PINNED. */
export async function setPinnedAchievement(code: string, pinned: boolean): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.rpc('set_pinned_achievement', {
    p_code: code,
    p_pinned: pinned,
  })
  if (error) throw error
}

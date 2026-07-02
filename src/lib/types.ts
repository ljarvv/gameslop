export interface Profile {
  id: string
  username: string
  display_name: string | null
  avatar_url: string | null
  bio: string | null
  is_admin: boolean
  created_at: string
  updated_at: string
}

/** Always computed server-side by get_profile_stats() — never stored. */
export interface ProfileStats {
  games_posted: number
  total_plays: number
  total_playtime_seconds: number // creator: time others spent on this user's games
  total_votes: number
  cursed_reacts: number
  /** Creator: total comments received across this user's published games. Absent on
   *  pre-00039 rows → treat as 0. */
  total_comments?: number
  player_playtime_seconds: number // player: time this user spent playing
  /** Player: total plays this user logged (count of play rows) — distinct from
   *  p_games_played (distinct games). Mirrors the creator's total_plays. Absent on
   *  pre-00038 rows → treat as 0. */
  player_plays?: number
  achievements_earned: number
  /** Count of this user's favorited (loved) PUBLISHED games, capped at 100 to match
   *  get_loved_games' limit — drives the Favorites tab count. Absent on pre-00037
   *  rows → treat as 0. */
  favorites_count?: number
}

export type GameStatus = 'draft' | 'published' | 'unpublished' | 'removed'
export type GameSource = 'code' | 'url'

export interface Game {
  id: string
  creator_id: string
  title: string
  slug: string
  description: string
  /** Genre slugs (controlled vocab, ≤3, first = primary) — see src/lib/genres.ts. */
  genres: string[]
  cover_url: string | null
  /** Provenance of cover_url: true = auto frame (ensureCover at serve), false =
   *  creator upload/crop/paste, null = none or a legacy pre-flag row. Lets the
   *  editor nudge "replace this auto frame" without mislabelling a real upload. */
  cover_is_auto: boolean | null
  source_type: GameSource
  code: string | null
  external_url: string | null
  status: GameStatus
  best_player_size: import('./player').PlayerSize | null
  device_optimization: import('./player').DeviceOpt | null
  best_orientation: import('./player').Orientation | null
  /** Comma-joined, priority-ordered orientation set the player cycles through
   *  (e.g. 'auto', 'auto,portrait', 'widescreen,portrait'). Null on legacy rows
   *  → the player falls back to its detected default / 2-way toggle. */
  orientations: string | null
  /** Field of view on a bigger screen: 'magnify' (locked, fair — the default) or
   *  'expand' (reveal more). Hosted games choose; URL games are always 'expand'.
   *  Null on legacy rows → resolved by `gameFov()` (defaults to 'magnify'). */
  fov_mode: import('./player').FovMode | null
  /** How much framing machinery a hosted game opts into: 'raw' (passthrough — the
   *  new-draft DEFAULT) or 'cabinet' (full machinery — the "Fit to screen" lever).
   *  URL games are always 'raw'. Null = a legacy pre-spectrum row → `gameIntervention()`
   *  treats it as 'cabinet'. */
  intervention_level: import('./player').InterventionLevel | null
  /** Optional comma-list of granular cabinet relaxations (see `FrameOverride`),
   *  e.g. 'allow_pinch_zoom,no_letterbox'. Null/empty = none. */
  frame_overrides: string | null
  /** Measured intrinsic game size, persisted so the player fits on first paint. */
  natural_width: number | null
  natural_height: number | null
  /** Creator's exact framing size when best_player_size === 'custom' (px). */
  frame_w: number | null
  frame_h: number | null
  previewed_at: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  /** If set, this row is a private "working copy" editing the game with this id
   *  (the original stays live until the copy is published). Null for real games. */
  revises: string | null
}

/** Lightweight creator info joined onto a game/comment. */
export interface CreatorRef {
  username: string
  display_name: string | null
  avatar_url: string | null
}

export interface GameWithCreator extends Game {
  creator: CreatorRef | null
}

export interface Comment {
  id: string
  game_id: string
  author_id: string
  body: string
  created_at: string
  author: CreatorRef | null
}

export interface GameInteractions {
  score: number
  userVote: -1 | 0 | 1
  cursedCount: number
  userCursed: boolean
  favoriteCount: number
  userFavorited: boolean
  playCount: number
  playtimeSeconds: number
  // Community "does it work on mobile?" tally + the viewer's own vote.
  mobileWorks: number
  mobileBroken: number
  userMobileVote: boolean | null
}

export type SortKey = 'hot' | 'new' | 'top' | 'playtime' | 'cursed' | 'loved'
export type TimeKey = 'today' | 'week' | 'month' | 'year' | 'all'

/** Time filter applies only to these sorts; hot & new are recency-based. */
export const TIME_AWARE_SORTS: SortKey[] = ['top', 'playtime', 'cursed', 'loved']

/** A row from get_games_feed(): a game plus its windowed stats. */
export interface FeedGame {
  id: string
  creator_id: string
  title: string
  slug: string
  description: string
  source_type: GameSource
  code: string | null
  external_url: string | null
  cover_url: string | null
  created_at: string
  creator_username: string
  creator_display_name: string | null
  creator_avatar_url: string | null
  device_optimization: import('./player').DeviceOpt | null
  best_player_size: import('./player').PlayerSize | null
  best_orientation: import('./player').Orientation | null
  genres: string[]
  score: number
  play_count: number
  playtime_seconds: number
  cursed_count: number
  loved_count: number // wire/DB name for the favorite count (reactions.kind='loved')
  mobile_works: number // community "works on mobile" tally (all-time)
  mobile_broken: number
}

export type DeviceFilter = 'all' | 'desktop' | 'mobile'

/** The viewer's own vote/cursed/favorited state, keyed by game id. */
export interface MyInteractions {
  votes: Record<string, -1 | 1>
  cursed: Record<string, true>
  favorited: Record<string, true>
}

export type CreatorSort = 'top' | 'playtime' | 'cursed'

/** A row from get_creator_board(). */
export interface CreatorRow {
  creator_id: string
  username: string
  display_name: string | null
  avatar_url: string | null
  // NOTE: best_score / best_cursed are TOTALS across all the creator's games (the
  // column names are legacy — see migration 41), not single-best-game values.
  /** Most Beloved rank metric: Σ over the creator's games of each game's net votes
   *  floored at 0 (net-negative games contribute 0, never subtract). */
  best_score: number
  /** Most Playtime rank metric: Σ seconds others spent across all their games. */
  total_playtime_seconds: number
  /** Most Cursed rank metric: Σ cursed reactions across all their games. */
  best_cursed: number
  total_plays: number
  games_count: number
  ach_count: number
  /** Codes of the creator's pinned trophies (their chosen flex), or null. */
  pinned_codes: string[] | null
  /** The creator's signature game for the ACTIVE board — their best-voted game on
   *  Most Beloved, most-played on Most Playtime, most-cursed on Most Cursed (chosen
   *  server-side by get_creator_board's p_sort). Used for the hero cover preview
   *  + the ▶ title line. */
  sig_slug: string | null
  sig_title: string | null
}

/** Minimal game payload for rendering a leaderboard podium preview. */
export interface PreviewGame {
  slug: string
  title: string
  source_type: GameSource
  code: string | null
  external_url: string | null
  cover_url: string | null
}

export interface BoardLeaders {
  top_creator: string | null
  playtime_creator: string | null
  cursed_creator: string | null
}

export type AchievementAudience = 'creator' | 'player'

export interface Achievement {
  id: string
  code: string
  name: string
  description: string | null
  /** Ladder this belongs to, e.g. 'serving' | 'votes' | 'patron_play'. */
  category: string
  audience: AchievementAudience
  /** Key into the user-metrics object this is measured against (null = manual). */
  metric: string | null
  /** Value of `metric` required to unlock (rank cutoff for leaderboard). */
  threshold: number | null
  /** Display order within its category, 1-based. */
  tier: number
  /** Rarity 1–5 (Common → Mythic); drives the halo/medal colour. */
  rarity: number
}

/** One of a user's earned trophies (with whether it's pinned to their case). */
export interface UserAchievement {
  achievement_id: string
  pinned: boolean
  earned_at: string
}

/** Every measurable number for a user, keyed by metric (from get_user_metrics). */
export type UserMetrics = Record<string, number>

import { supabase } from './supabase'
import { invalidateFeedSnapshots } from './feedCache'
import { makeSlug, stripCodeFence } from './slug'
import {
  DEVICE_DESKTOP_ONLY,
  type DeviceOpt,
  type FovMode,
  type InterventionLevel,
  type Orientation,
  type PlayerSize,
} from './player'
import type {
  Comment,
  DeviceFilter,
  FeedGame,
  Game,
  GameInteractions,
  GameStatus,
  GameWithCreator,
  MyInteractions,
  PreviewGame,
  SortKey,
  TimeKey,
} from './types'

const CREATOR_SELECT =
  'creator:profiles!games_creator_id_fkey(username,display_name,avatar_url)'

/** Identity/lifecycle columns that must NOT be copied when cloning a game into a
 *  working-copy revision (nor carried back when the revision is published). This is
 *  the TypeScript twin of the deny-list in `publish_revision` (migration 00031);
 *  keeping the two in sync is the ONLY maintenance the revision flow needs — every
 *  other column (content + framing, present and future) carries automatically. */
const REVISION_DENY_LIST = [
  'id',
  'creator_id',
  'slug',
  'status',
  'revises',
  'created_at',
  'updated_at',
  'previewed_at',
  'published_at',
] as const

export interface NewGameInput {
  title: string
  description: string
  sourceType: 'code' | 'url'
  code?: string
  externalUrl?: string
}

/** Insert a game, retrying once on the rare slug collision. */
export async function submitGame(
  creatorId: string,
  input: NewGameInput,
): Promise<GameWithCreator> {
  if (!supabase) throw new Error('Supabase is not configured')

  const row = {
    creator_id: creatorId,
    title: input.title.trim(),
    description: input.description.trim(),
    source_type: input.sourceType,
    code: input.sourceType === 'code' ? stripCodeFence(input.code ?? '') : null,
    external_url: input.sourceType === 'url' ? (input.externalUrl ?? '').trim() : null,
    // New drafts are desktop-only until the creator tests on a phone and ticks
    // "Mobile friendly" — the badge is opt-in, never the silent default.
    device_optimization: DEVICE_DESKTOP_ONLY,
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase
      .from('games')
      .insert({ ...row, slug: makeSlug(input.title) })
      .select(`*, ${CREATOR_SELECT}`)
      .single()
    if (!error) return data as GameWithCreator
    if (error.code !== '23505') throw error // not a unique-violation → real error
  }
  throw new Error('Could not generate a unique URL for this game. Try again.')
}

/** Batch-fetch minimal published game payloads by slug (for podium previews). */
export async function fetchPreviewGames(slugs: string[]): Promise<PreviewGame[]> {
  if (!supabase || slugs.length === 0) return []
  const { data } = await supabase
    .from('games')
    .select('slug,title,source_type,code,external_url,cover_url')
    .in('slug', slugs)
    .eq('status', 'published')
  return (data as PreviewGame[] | null) ?? []
}

export async function fetchGameBySlug(slug: string): Promise<GameWithCreator | null> {
  if (!supabase) return null
  // Via RPC so unlisted ('unpublished') games are reachable by exact slug only
  // (playable by link, never enumerable). Returns published/unlisted to anyone,
  // and the creator's own drafts/removed to them.
  const { data } = await supabase.rpc('get_game_by_slug', { p_slug: slug })
  const game = (data as Game[] | null)?.[0]
  if (!game) return null
  const { data: creator } = await supabase
    .from('profiles')
    .select('username,display_name,avatar_url')
    .eq('id', game.creator_id)
    .maybeSingle()
  return { ...game, creator: (creator as GameWithCreator['creator']) ?? null }
}

/** The feed: games + windowed stats, sorted/filtered server-side. Optionally
 *  scoped to one creator (for their profile's "Served slop"). */
export async function fetchFeed(
  sort: SortKey,
  timeframe: TimeKey,
  device: DeviceFilter = 'all',
  creatorId: string | null = null,
  genre: string | null = null,
): Promise<FeedGame[]> {
  if (!supabase) return []
  // p_genre is omitted when null so the main feed still resolves against a DB where
  // migration 00050 (the 5-arg get_games_feed) hasn't been applied yet — PostgREST
  // matches the 4-arg form. Only genre landing pages (genre set) need the new signature.
  const params: Record<string, unknown> = {
    p_sort: sort,
    p_timeframe: timeframe,
    p_device: device,
    p_creator: creatorId,
  }
  if (genre !== null) params.p_genre = genre
  const { data, error } = await supabase.rpc('get_games_feed', params)
  if (error) {
    console.error('feed error', error)
    return []
  }
  return (data as FeedGame[] | null) ?? []
}

/** Save field edits to any of the owner's games — draft OR live (the RLS update
 *  policy is owner-scoped for every status, so this same patch works whether the
 *  game is a private draft or already published/unlisted). Owner only (RLS). */
export async function updateGame(
  gameId: string,
  fields: {
    title?: string
    description?: string
    genres?: string[]
    source_type?: 'code' | 'url'
    code?: string | null
    external_url?: string | null
    device_optimization?: DeviceOpt
    best_orientation?: Orientation
    best_player_size?: PlayerSize
    orientations?: string | null
    fov_mode?: FovMode | null
    frame_w?: number | null
    frame_h?: number | null
    intervention_level?: InterventionLevel | null
    frame_overrides?: string | null
  },
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const patch: Record<string, unknown> = {}
  if (fields.title !== undefined) patch.title = fields.title.trim()
  if (fields.description !== undefined) patch.description = fields.description.trim()
  if (fields.genres !== undefined) patch.genres = fields.genres
  if (fields.source_type !== undefined) patch.source_type = fields.source_type
  if (fields.code !== undefined) patch.code = fields.code === null ? null : stripCodeFence(fields.code)
  if (fields.external_url !== undefined)
    patch.external_url = fields.external_url ? fields.external_url.trim() : null
  if (fields.device_optimization !== undefined)
    patch.device_optimization = fields.device_optimization
  if (fields.best_orientation !== undefined)
    patch.best_orientation = fields.best_orientation
  if (fields.best_player_size !== undefined)
    patch.best_player_size = fields.best_player_size
  if (fields.orientations !== undefined) patch.orientations = fields.orientations
  if (fields.fov_mode !== undefined) patch.fov_mode = fields.fov_mode
  if (fields.frame_w !== undefined) patch.frame_w = fields.frame_w
  if (fields.frame_h !== undefined) patch.frame_h = fields.frame_h
  if (fields.intervention_level !== undefined)
    patch.intervention_level = fields.intervention_level
  if (fields.frame_overrides !== undefined) patch.frame_overrides = fields.frame_overrides
  const { error } = await supabase.from('games').update(patch).eq('id', gameId)
  if (error) throw error
}

/** Open the creator's private "working copy" for editing a live game — reusing
 *  an existing one if they're mid-edit, else cloning the parent into a fresh
 *  draft whose `revises` points back at it. The parent is never touched; the
 *  copy is a normal draft (auto-saves, phone-testable by its own slug). */
export async function getOrCreateRevision(
  parent: Game,
  creatorId: string,
): Promise<GameWithCreator> {
  if (!supabase) throw new Error('Supabase is not configured')

  const { data: existing } = await supabase
    .from('games')
    .select(`*, ${CREATOR_SELECT}`)
    .eq('revises', parent.id)
    .eq('creator_id', creatorId)
    .limit(1)
  const open = (existing as GameWithCreator[] | null)?.[0]
  if (open) return open

  // Clone every column of the parent into the working copy EXCEPT the identity/
  // lifecycle deny-list — mirroring publish_revision (migration 00031) so a new
  // content/framing column carries forward automatically, with no field-by-field
  // list to keep in sync. `Game` maps 1:1 to the games columns; `creator` (only on
  // GameWithCreator) is a join, not a column, so it's stripped before insert.
  const base: Record<string, unknown> = { ...parent }
  for (const k of REVISION_DENY_LIST) delete base[k]
  delete base.creator
  base.creator_id = creatorId
  base.status = 'draft'
  base.revises = parent.id
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase
      .from('games')
      .insert({ ...base, slug: makeSlug(parent.title) })
      .select(`*, ${CREATOR_SELECT}`)
      .single()
    if (!error) return data as GameWithCreator
    if (error.code !== '23505') throw error // not a slug collision → real error
  }
  throw new Error('Could not start an edit. Try again.')
}

/** Is there an open working copy editing this game? (Owner-only signal for the
 *  "you have unpublished edits" affordance.) */
export async function fetchOpenRevision(
  parentId: string,
  creatorId: string,
): Promise<{ id: string; slug: string } | null> {
  if (!supabase) return null
  const { data } = await supabase
    .from('games')
    .select('id, slug')
    .eq('revises', parentId)
    .eq('creator_id', creatorId)
    .limit(1)
  return (data as { id: string; slug: string }[] | null)?.[0] ?? null
}

/** Promote a working-copy revision onto its parent (atomic, owner-gated) and
 *  delete the copy. Returns the parent's public slug. */
export async function publishRevision(revisionId: string): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase.rpc('publish_revision', { p_revision: revisionId })
  if (error) throw error
  invalidateFeedSnapshots() // the feed's contents changed — drop cached views so a return refetches
  return data as string
}

/** Creator unpublishes (→ unlisted) or republishes their own game. Owner only (RLS). */
export async function setGameStatus(
  gameId: string,
  status: 'published' | 'unpublished',
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.from('games').update({ status }).eq('id', gameId)
  if (error) throw error
  invalidateFeedSnapshots() // publish/unpublish changes what the feed shows
}

/** Delete a game (used for tossing out drafts). Owner only (RLS). */
export async function deleteGame(gameId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.from('games').delete().eq('id', gameId)
  if (error) throw error
  invalidateFeedSnapshots() // a removed game shouldn't linger in a cached feed
}

/** Publish a draft. All editable fields (device, orientation, framing, content)
 *  are flushed by the caller's preceding updateGame(buildEdits()) — this just
 *  flips the status and stamps the publish time. Owner only. */
export async function publishGame(gameId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured')
  const now = new Date().toISOString()
  const { error } = await supabase
    .from('games')
    .update({ status: 'published', previewed_at: now, published_at: now })
    .eq('id', gameId)
  if (error) throw error
  invalidateFeedSnapshots() // a freshly served game must show up when the viewer returns to the feed
}

/** The viewer's own votes + cursed reacts for a set of games (one round-trip each). */
export async function fetchMyInteractions(
  gameIds: string[],
  userId: string | null,
): Promise<MyInteractions> {
  const empty: MyInteractions = { votes: {}, cursed: {}, favorited: {} }
  if (!supabase || !userId || gameIds.length === 0) return empty

  const [votesRes, reactsRes] = await Promise.all([
    supabase.from('votes').select('game_id, value').eq('voter_id', userId).in('game_id', gameIds),
    supabase
      .from('reactions')
      .select('game_id, kind')
      .eq('user_id', userId)
      .in('kind', ['cursed', 'loved'])
      .in('game_id', gameIds),
  ])

  const votes: Record<string, -1 | 1> = {}
  for (const r of (votesRes.data as { game_id: string; value: -1 | 1 }[] | null) ?? []) {
    votes[r.game_id] = r.value
  }
  const cursed: Record<string, true> = {}
  const favorited: Record<string, true> = {}
  for (const r of (reactsRes.data as { game_id: string; kind: string }[] | null) ?? []) {
    if (r.kind === 'cursed') cursed[r.game_id] = true
    else if (r.kind === 'loved') favorited[r.game_id] = true
  }
  return { votes, cursed, favorited }
}

/** Vote tally, the viewer's own vote, cursed reacts, play count. */
export async function fetchInteractions(
  gameId: string,
  userId: string | null,
): Promise<GameInteractions> {
  const empty: GameInteractions = {
    score: 0,
    userVote: 0,
    cursedCount: 0,
    userCursed: false,
    favoriteCount: 0,
    userFavorited: false,
    playCount: 0,
    playtimeSeconds: 0,
    mobileWorks: 0,
    mobileBroken: 0,
    userMobileVote: null,
  }
  if (!supabase) return empty

  const [
    votesRes,
    cursedRes,
    favRes,
    playsRes,
    mobileWorksRes,
    mobileBrokenRes,
    mineVoteRes,
    myReactsRes,
    myMobileRes,
  ] = await Promise.all([
    supabase.from('votes').select('value').eq('game_id', gameId),
    supabase
      .from('reactions')
      .select('*', { count: 'exact', head: true })
      .eq('game_id', gameId)
      .eq('kind', 'cursed'),
    supabase
      .from('reactions')
      .select('*', { count: 'exact', head: true })
      .eq('game_id', gameId)
      .eq('kind', 'loved'),
    supabase.from('plays').select('seconds_played').eq('game_id', gameId),
    supabase
      .from('mobile_votes')
      .select('*', { count: 'exact', head: true })
      .eq('game_id', gameId)
      .eq('works', true),
    supabase
      .from('mobile_votes')
      .select('*', { count: 'exact', head: true })
      .eq('game_id', gameId)
      .eq('works', false),
    userId
      ? supabase
          .from('votes')
          .select('value')
          .eq('game_id', gameId)
          .eq('voter_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    userId
      ? supabase
          .from('reactions')
          .select('kind')
          .eq('game_id', gameId)
          .eq('user_id', userId)
          .in('kind', ['cursed', 'loved'])
      : Promise.resolve({ data: [] }),
    userId
      ? supabase
          .from('mobile_votes')
          .select('works')
          .eq('game_id', gameId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const score = (votesRes.data ?? []).reduce(
    (sum: number, r: { value: number }) => sum + r.value,
    0,
  )
  const myKinds = new Set(
    ((myReactsRes.data as { kind: string }[] | null) ?? []).map((r) => r.kind),
  )

  // Sum playtime client-side from the play rows (mirrors how score sums votes).
  const plays = (playsRes.data as { seconds_played: number | null }[] | null) ?? []
  const playtimeSeconds = plays.reduce((sum, p) => sum + (p.seconds_played ?? 0), 0)

  return {
    score,
    userVote: ((mineVoteRes.data as { value: number } | null)?.value ?? 0) as -1 | 0 | 1,
    cursedCount: cursedRes.count ?? 0,
    userCursed: myKinds.has('cursed'),
    favoriteCount: favRes.count ?? 0,
    userFavorited: myKinds.has('loved'),
    playCount: plays.length,
    playtimeSeconds,
    mobileWorks: mobileWorksRes.count ?? 0,
    mobileBroken: mobileBrokenRes.count ?? 0,
    userMobileVote: (myMobileRes.data as { works: boolean } | null)?.works ?? null,
  }
}

/** Set the viewer's vote to -1/0/1 (0 removes it). */
export async function setVote(gameId: string, userId: string, value: -1 | 0 | 1) {
  if (!supabase) return
  if (value === 0) {
    await supabase.from('votes').delete().eq('game_id', gameId).eq('voter_id', userId)
    return
  }
  await supabase
    .from('votes')
    .upsert({ game_id: gameId, voter_id: userId, value }, { onConflict: 'game_id,voter_id' })
}

export async function setCursed(gameId: string, userId: string, on: boolean) {
  if (!supabase) return
  if (on) {
    await supabase
      .from('reactions')
      .upsert(
        { game_id: gameId, user_id: userId, kind: 'cursed' },
        { onConflict: 'game_id,user_id,kind' },
      )
  } else {
    await supabase
      .from('reactions')
      .delete()
      .eq('game_id', gameId)
      .eq('user_id', userId)
      .eq('kind', 'cursed')
  }
}

/** ★ Favorite a game (or un-favorite it). Same shape as setCursed; the DB
 *  reaction kind stays 'loved' (the wire name). Favoriting a game lists it
 *  under "Favorited slop" on the user's profile. */
export async function setFavorite(gameId: string, userId: string, on: boolean) {
  if (!supabase) return
  if (on) {
    await supabase
      .from('reactions')
      .upsert(
        { game_id: gameId, user_id: userId, kind: 'loved' },
        { onConflict: 'game_id,user_id,kind' },
      )
  } else {
    await supabase
      .from('reactions')
      .delete()
      .eq('game_id', gameId)
      .eq('user_id', userId)
      .eq('kind', 'loved')
  }
}

/** Cast / change / retract the viewer's "does it work on mobile?" vote.
 *  works=true → it works, false → it doesn't, null → retract the vote. */
export async function setMobileVote(gameId: string, userId: string, works: boolean | null) {
  if (!supabase) return
  if (works === null) {
    await supabase.from('mobile_votes').delete().eq('game_id', gameId).eq('user_id', userId)
    return
  }
  await supabase
    .from('mobile_votes')
    .upsert({ game_id: gameId, user_id: userId, works }, { onConflict: 'game_id,user_id' })
}

/** Admin-only: correct a game's stored mobile-friendly flag (the enforcement
 *  backstop to the community poll). Gated server-side by admin_set_device. */
export async function adminSetDevice(gameId: string, device: DeviceOpt) {
  if (!supabase) return
  const { error } = await supabase.rpc('admin_set_device', {
    p_game_id: gameId,
    p_device: device,
  })
  if (error) throw error
}

/** Games a user has favorited (any creator), feed-shaped, most-recent first.
 *  Backed by the get_loved_games RPC (kind='loved' is the DB/wire name). */
export async function fetchFavorites(userId: string): Promise<FeedGame[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_loved_games', { p_user: userId })
  if (error) {
    console.error('favorites error', error)
    return []
  }
  return (data as FeedGame[] | null) ?? []
}

export async function recordPlay(gameId: string, userId: string | null, seconds: number) {
  if (!supabase) return
  await supabase.from('plays').insert({
    game_id: gameId,
    player_id: userId,
    seconds_played: Math.max(0, Math.min(86400, Math.round(seconds))),
  })
}

/** Persist a game's measured natural size so the player fits on first paint.
 *  Owner can always update (drafts stay accurate); others backfill set-once. */
export async function saveNaturalSize(gameId: string, w: number, h: number): Promise<void> {
  if (!supabase) return
  await supabase.rpc('set_game_natural_size', {
    p_game: gameId,
    p_w: Math.round(w),
    p_h: Math.round(h),
  })
}

/** Upload a thumbnail image (a webp Blob) for a game and persist it as the
 *  game's cover. The object lives at covers/<creatorId>/<gameId>.webp (storage RLS
 *  scopes writes to the creator's own folder); a ?v= cache-buster makes a re-capture
 *  show immediately despite the stable path. Owner-only via set_game_cover. */
export async function saveCover(
  gameId: string,
  creatorId: string,
  blob: Blob,
  isAuto = false,
): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured')
  const path = `${creatorId}/${gameId}.webp`
  const { error: upErr } = await supabase.storage
    .from('covers')
    .upload(path, blob, { upsert: true, contentType: blob.type || 'image/webp', cacheControl: '31536000' })
  if (upErr) throw upErr
  const { data } = supabase.storage.from('covers').getPublicUrl(path)
  const url = `${data.publicUrl}?v=${Date.now()}`
  // isAuto flags an ensureCover snapshot vs a creator's own upload, so the editor
  // can nudge "replace this auto frame" without mislabelling a real upload.
  const { error } = await supabase.rpc('set_game_cover', {
    p_game: gameId,
    p_url: url,
    p_is_auto: isAuto,
  })
  if (error) throw error
  return url
}

/** Clear a game's cover (→ falls back to the auto/live thumbnail). Owner-only. */
export async function clearCover(gameId: string): Promise<void> {
  if (!supabase) return
  await supabase.rpc('set_game_cover', { p_game: gameId, p_url: null })
}

/** A `data:image/...` URL → a Blob, for uploading a captured/cropped frame. */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob()
}

/** Log a share-intent (Reddit/X/copy). Authenticated only; deduped per user
 *  server-side so re-sharing doesn't inflate a creator's count. */
export async function recordShare(
  gameId: string,
  userId: string | null,
  channel?: string,
): Promise<void> {
  if (!supabase || !userId) return
  await supabase.rpc('record_share', { p_game: gameId, p_channel: channel ?? null })
}

export async function fetchComments(gameId: string): Promise<Comment[]> {
  if (!supabase) return []
  const { data } = await supabase
    .from('comments')
    .select('*, author:profiles!comments_author_id_fkey(username,display_name,avatar_url)')
    .eq('game_id', gameId)
    .order('created_at', { ascending: true })
  return (data as Comment[] | null) ?? []
}

export async function addComment(gameId: string, authorId: string, body: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase
    .from('comments')
    .insert({ game_id: gameId, author_id: authorId, body: body.trim() })
  if (error) throw error
}

export async function deleteComment(commentId: string) {
  if (!supabase) return
  await supabase.from('comments').delete().eq('id', commentId)
}

export async function reportGame(gameId: string, reporterId: string, reason: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase
    .from('reports')
    .insert({ game_id: gameId, reporter_id: reporterId, reason: reason.trim() || null })
  if (error && error.code !== '23505') throw error // ignore "already reported"
}

export async function adminSetStatus(gameId: string, status: GameStatus) {
  if (!supabase) return
  const { error } = await supabase.rpc('admin_set_game_status', {
    p_game_id: gameId,
    p_status: status,
  })
  if (error) throw error
}

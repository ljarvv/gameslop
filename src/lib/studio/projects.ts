/**
 * GAMESLOP STUDIO — saved-project persistence (logged-in creators).
 *
 * Anonymous work stays in localStorage (the pop-out scratch reads it); once a creator
 * is logged in, their work is backed by a `studio_projects` row so it survives a cache
 * clear and follows them across devices. RLS is owner-scoped, so every call here only
 * ever touches the caller's own rows. Requires migration 00051_studio_projects.sql.
 */

import { supabase } from '../supabase'
import type { Game, GameStatus } from '../types'

export interface StudioProjectRow {
  id: string
  owner_id: string
  title: string
  code: string
  orientation_target: string
  model: string | null
  messages: {
    role: string
    text: string
    bad?: boolean
    at?: number
    prompt?: string
    kind?: string
    thumbs?: string[]
    /** The AI-authored changelog card ({title, bullets}) persisted with a build turn. */
    summary?: { title: string; bullets: string[] }
    /** Durable studio_versions row id for this patch — lets the version rail Restore it on any device. */
    vid?: string
    /** Health-check error context / double-miss rebuild instruction (chat action buttons). */
    fixCtx?: string
    rebuild?: string
  }[]
  game_id: string | null
  created_at: string
  updated_at: string
}

export interface ProjectFields {
  title: string
  code: string
  orientationTarget: string
  model: string | null
  messages: unknown
}

export interface ProjectGameState {
  status: GameStatus
  slug: string
  cover_url: string | null
}

/** For each project's linked game (`game_id`), its live status/slug/cover — so the Studio
 *  dashboard can label a project In progress / Draft / Served and link straight to it. Owner-
 *  only reads (the games RLS select policy lets a creator see their OWN games at any status,
 *  per migration 00003). Keyed by game id; a game_id whose row is gone is simply absent. */
export async function fetchProjectGameStates(
  gameIds: string[],
): Promise<Record<string, ProjectGameState>> {
  if (!supabase || gameIds.length === 0) return {}
  const { data, error } = await supabase
    .from('games')
    .select('id,status,slug,cover_url')
    .in('id', Array.from(new Set(gameIds)))
  if (error) {
    console.error('studio project states', error)
    return {}
  }
  const map: Record<string, ProjectGameState> = {}
  for (const g of (data as
    | { id: string; status: GameStatus; slug: string; cover_url: string | null }[]
    | null) ?? []) {
    map[g.id] = { status: g.status, slug: g.slug, cover_url: g.cover_url }
  }
  return map
}

/** The caller's projects, newest-touched first (for the "your projects" menu). */
export async function listProjects(ownerId: string): Promise<StudioProjectRow[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('studio_projects')
    .select('*')
    .eq('owner_id', ownerId)
    .order('updated_at', { ascending: false })
    .limit(50)
  if (error) {
    console.error('studio projects list', error)
    return []
  }
  return (data as StudioProjectRow[] | null) ?? []
}

export async function createProject(ownerId: string, f: ProjectFields): Promise<StudioProjectRow> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('studio_projects')
    .insert({
      owner_id: ownerId,
      title: f.title.trim() || 'Untitled slop',
      code: f.code,
      orientation_target: f.orientationTarget,
      model: f.model,
      messages: f.messages ?? [],
    })
    .select('*')
    .single()
  if (error) throw error
  return data as StudioProjectRow
}

/** Debounced by the caller — patches only the provided fields. Returns whether the save
 *  actually landed, so the UI can show "Saving…/Save failed" instead of a false "Saved".
 *  (updated_at is stamped server-side by the trigger in migration 00051.) */
export async function saveProject(id: string, f: Partial<ProjectFields>): Promise<boolean> {
  if (!supabase) return false
  const patch: Record<string, unknown> = {}
  if (f.title !== undefined) patch.title = f.title.trim() || 'Untitled slop'
  if (f.code !== undefined) patch.code = f.code
  if (f.orientationTarget !== undefined) patch.orientation_target = f.orientationTarget
  if (f.model !== undefined) patch.model = f.model
  if (f.messages !== undefined) patch.messages = f.messages
  if (Object.keys(patch).length === 0) return true
  const { error } = await supabase.from('studio_projects').update(patch).eq('id', id)
  if (error) {
    console.error('studio project save', error)
    return false
  }
  return true
}

export async function deleteProject(id: string): Promise<void> {
  if (!supabase) return
  await supabase.from('studio_projects').delete().eq('id', id)
}

/** Record the draft/game a project was Served as. */
export async function linkProjectGame(id: string, gameId: string): Promise<void> {
  if (!supabase) return
  await supabase.from('studio_projects').update({ game_id: gameId }).eq('id', id)
}

/* ---- the arcade→Studio round-trip (the /studio?game= door) --------------------------
 * A game's kitchen side. findProjectByGame is the reverse of the game_id link (most
 * recently touched wins if several point at one game); the fetchOwnGame* helpers read the
 * caller's own games rows (owner RLS — migration 00003 lets creators see their games at
 * any status); fetchOpenRevisionFor surfaces the freshest code when a working copy is
 * already open (the round-trip rule: the game's latest code wins on entry). */

/** The most recently touched project whose game_id points at this game, if any. */
export async function findProjectByGame(
  ownerId: string,
  gameId: string,
): Promise<StudioProjectRow | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('studio_projects')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('game_id', gameId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('studio find project by game', error)
    return null
  }
  return (data as StudioProjectRow | null) ?? null
}

/** Any game the CALLER may see, by exact slug — via the same link-access RPC the game page
 *  uses (published/unlisted to anyone, link-only drafts by exact slug, removed only to the
 *  owner). This is Remix's authorization boundary: if you can play it, you can remix it. */
export async function fetchPlayableGameBySlug(slug: string): Promise<Game | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_game_by_slug', { p_slug: slug })
  if (error) {
    console.error('studio fetch playable game', error)
    return null
  }
  return (data as Game[] | null)?.[0] ?? null
}

/** The caller's own games row by slug (any status — owner RLS scopes it). */
export async function fetchOwnGameBySlug(slug: string): Promise<Game | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('games').select('*').eq('slug', slug).maybeSingle()
  if (error) {
    console.error('studio fetch game by slug', error)
    return null
  }
  return (data as Game | null) ?? null
}

/** The caller's own games row by id (used to resolve a working copy's parent). */
export async function fetchOwnGameById(id: string): Promise<Game | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('games').select('*').eq('id', id).maybeSingle()
  if (error) {
    console.error('studio fetch game by id', error)
    return null
  }
  return (data as Game | null) ?? null
}

/** The open working copy of a served game (id/slug/code/updated_at), if one exists — its
 *  code is fresher than the parent's, so the door seeds from it. */
export async function fetchOpenRevisionFor(
  parentId: string,
  ownerId: string,
): Promise<{ id: string; slug: string; code: string | null; updated_at: string } | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('games')
    .select('id,slug,code,updated_at')
    .eq('revises', parentId)
    .eq('creator_id', ownerId)
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('studio fetch open revision', error)
    return null
  }
  return (
    (data as { id: string; slug: string; code: string | null; updated_at: string } | null) ?? null
  )
}

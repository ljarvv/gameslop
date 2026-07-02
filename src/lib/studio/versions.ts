/**
 * GAMESLOP STUDIO — durable version history (requires migration 00052_studio_versions).
 *
 * Every successful build/patch records a version row so a project's history survives the
 * device: each patch message carries its row id (`vid`), and the workspace's version rail
 * restores from it on any device. The localStorage snapshot stack (history.ts) stays as the
 * instant same-device fallback; THIS is the cross-device memory. Bounded: the client prunes
 * beyond the newest KEEP_VERSIONS per project after each insert.
 *
 * Owner-only RLS; everything degrades to empty/null when Supabase (or the migration)
 * isn't there yet — Studio must never break on a missing table.
 */

import { supabase } from '../supabase'

export const KEEP_VERSIONS = 12

export interface StudioVersionMeta {
  id: string
  project_id: string
  n: number
  prompt: string | null
  kind: 'create' | 'edit' | 'restore' | 'import'
  summary: { title: string; bullets: string[] } | null
  model: string | null
  created_at: string
}

export interface StudioVersionRow extends StudioVersionMeta {
  owner_id: string
  code: string
}

/** A project's versions, newest first — meta only (code is fetched per-restore).
 *  Currently has no UI caller (the rail derives from chat messages + vid); kept as the
 *  table's natural list API — the reconciliation candidate if rails ever need backfill. */
export async function listVersions(projectId: string): Promise<StudioVersionMeta[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('studio_versions')
    .select('id,project_id,n,prompt,kind,summary,model,created_at')
    .eq('project_id', projectId)
    .order('n', { ascending: false })
    .limit(KEEP_VERSIONS)
  if (error) {
    console.error('studio versions list', error)
    return []
  }
  return (data as StudioVersionMeta[] | null) ?? []
}

/** One version WITH its code (for restore / open). */
export async function fetchVersion(id: string): Promise<StudioVersionRow | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('studio_versions')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) {
    console.error('studio version fetch', error)
    return null
  }
  return (data as StudioVersionRow | null) ?? null
}

/** Record a new version (n = max+1) and prune beyond the newest KEEP_VERSIONS.
 *  Fire-and-forget friendly: returns the meta row, or null on any failure. */
export async function addVersion(
  ownerId: string,
  projectId: string,
  v: {
    code: string
    prompt: string | null
    kind: StudioVersionMeta['kind']
    summary: { title: string; bullets: string[] } | null
    model: string | null
  },
): Promise<StudioVersionMeta | null> {
  if (!supabase) return null
  const sb = supabase

  // A FAILED max-n read must abort, not default to 0 — inserting n=1 into a full history
  // mislabels the newest build as the oldest and the next prune would destroy it.
  const maxN = async (): Promise<number | null> => {
    const { data: top, error } = await sb
      .from('studio_versions')
      .select('n')
      .eq('project_id', projectId)
      .order('n', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      console.error('studio version max-n', error)
      return null
    }
    return ((top as { n: number } | null)?.n ?? 0) + 1
  }
  const insertAt = (n: number) =>
    sb
      .from('studio_versions')
      .insert({
        project_id: projectId,
        owner_id: ownerId,
        n,
        code: v.code,
        prompt: v.prompt,
        kind: v.kind,
        summary: v.summary,
        model: v.model,
      })
      .select('id,project_id,n,prompt,kind,summary,model,created_at')
      .single()

  let n = await maxN()
  if (n === null) return null
  let { data, error } = await insertAt(n)
  if (error && (error as { code?: string }).code === '23505') {
    // Two writers raced the same number (unique (project_id, n) index) — renumber once.
    n = await maxN()
    if (n === null) return null
    ;({ data, error } = await insertAt(n))
  }
  if (error) {
    console.error('studio version add', error)
    return null
  }
  if (n > KEEP_VERSIONS) {
    // Keep the newest KEEP_VERSIONS: drop everything numbered at or below n - KEEP.
    void sb
      .from('studio_versions')
      .delete()
      .eq('project_id', projectId)
      .lte('n', n - KEEP_VERSIONS)
  }
  return data as StudioVersionMeta
}

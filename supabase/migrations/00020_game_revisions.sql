-- GAMESLOP migration 20: edit a published game via a private "working copy".
--
-- A creator edits a live game by spinning up a private copy (status 'draft')
-- whose `revises` points at the original. The ORIGINAL stays published and in
-- the feeds the whole time, serving its current version — it is never touched
-- until the creator publishes. The copy is a normal draft for every other
-- purpose, so it auto-saves and is phone-testable at its OWN /g/<slug> link
-- (separate from the public slug) with zero new plumbing. Publishing promotes
-- the copy's content onto the original (same id / slug / votes / plays) and
-- deletes the copy.

alter table public.games
  add column if not exists revises uuid references public.games(id) on delete cascade;

create index if not exists games_revises_idx on public.games (revises);

-- Promote a working-copy revision onto its parent, then delete the copy.
-- Owner-gated (caller must own both) and atomic. Returns the parent's slug.
create or replace function public.publish_revision(p_revision uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  rev public.games;
  parent_slug text;
begin
  select * into rev from public.games where id = p_revision;
  if rev.id is null then
    raise exception 'revision not found';
  end if;
  if rev.revises is null then
    raise exception 'not a revision';
  end if;
  if rev.creator_id <> auth.uid() then
    raise exception 'not your revision';
  end if;

  update public.games p set
    title               = rev.title,
    description         = rev.description,
    source_type         = rev.source_type,
    code                = rev.code,
    external_url        = rev.external_url,
    device_optimization = rev.device_optimization,
    best_orientation    = rev.best_orientation,
    best_player_size    = rev.best_player_size,
    natural_width       = rev.natural_width,
    natural_height      = rev.natural_height
  where p.id = rev.revises and p.creator_id = auth.uid()
  returning p.slug into parent_slug;

  if parent_slug is null then
    raise exception 'parent game not found or not yours';
  end if;

  delete from public.games where id = p_revision;
  return parent_slug;
end;
$$;

grant execute on function public.publish_revision(uuid) to authenticated;

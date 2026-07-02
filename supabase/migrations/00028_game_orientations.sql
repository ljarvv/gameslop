-- 00028_game_orientations.sql
-- Multi-orientation support: a game can declare an ORDERED SET of orientations
-- the player cycles through, instead of a single best_orientation. Stored
-- comma-joined in priority order (auto,widescreen,portrait). NULL = legacy row,
-- the player falls back to its detected default / 2-way toggle.
--
-- Additive and non-destructive: best_player_size / best_orientation are left
-- untouched so existing games render unchanged and no backfill is needed. Only
-- FLUID games ever store >1 orientation; fixed/dom games store 'auto' (or NULL).

alter table public.games add column if not exists orientations text;

-- Future inserts (new drafts) default to single 'auto' — a no-toggle game until
-- the creator opts into more orientations. Done as a SEPARATE step so EXISTING
-- rows stay NULL (legacy → the player keeps their old 2-way fluid toggle).
alter table public.games alter column orientations set default 'auto';

-- Vocabulary + format guard: NULL, or a comma-joined list of the allowed tokens.
alter table public.games drop constraint if exists games_orientations_check;
alter table public.games
  add constraint games_orientations_check
  check (
    orientations is null
    or orientations ~ '^(auto|widescreen|portrait)(,(auto|widescreen|portrait))*$'
  );

-- Carry the new column through publish_revision (editing a LIVE game promotes a
-- working copy onto the parent), mirroring the existing framing fields.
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
    cover_url           = rev.cover_url,
    device_optimization = rev.device_optimization,
    best_orientation    = rev.best_orientation,
    best_player_size    = rev.best_player_size,
    orientations        = rev.orientations,
    frame_w             = rev.frame_w,
    frame_h             = rev.frame_h,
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

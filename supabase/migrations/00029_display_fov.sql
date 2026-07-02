-- 00029_display_fov.sql
-- Field of view (FOV) — the second display axis, independent of shape/orientation.
-- 'magnify' (default): the world is locked to the frame and only scaled up, so
-- every player sees the same field of view (fair, consistent — the arcade-cabinet
-- default). 'expand': the game's viewport tracks the screen, so a bigger view
-- reveals more of the world (sandbox / cozy / generative games).
--
-- Locking ('magnify') is only possible for code games we HOST; a cross-origin
-- linked (URL) game can't be reached into, so the app always treats URL games as
-- 'expand' regardless of this column. Apply AFTER 00028_game_orientations.sql.
--
-- Additive and non-destructive: existing rows stay NULL → the player resolves them
-- via gameFov() (defaults to 'magnify'), so nothing changes for already-served games.

alter table public.games add column if not exists fov_mode text;

-- New drafts default to 'magnify' (the fair, consistent default). Done as a
-- separate step so EXISTING rows stay NULL (legacy → resolved to 'magnify' anyway).
alter table public.games alter column fov_mode set default 'magnify';

alter table public.games drop constraint if exists games_fov_mode_check;
alter table public.games
  add constraint games_fov_mode_check
  check (fov_mode is null or fov_mode in ('magnify', 'expand'));

-- Carry the new column through publish_revision (promoting a working copy onto the
-- parent), mirroring the existing framing fields.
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
    fov_mode            = rev.fov_mode,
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

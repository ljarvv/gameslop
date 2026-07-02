-- GAMESLOP migration 26: creator-controlled framing (the "Display" control)
--
-- Auto-framing stays the default and does the work. This adds a creator override
-- for the long tail where auto gets it wrong or an orientation is broken:
--   - best_player_size gains a 'custom' value (an exact creator-set aspect),
--   - frame_w / frame_h hold that custom size (px; only set when 'custom').
-- A forced shape (any best_player_size other than 'auto_fit') is the "lock" —
-- the player hides the orientation toggle so players can't flip to a broken view.
-- No new boolean needed: the lock is implied by a non-auto_fit size.

-- ============================================================
-- 1. Custom-size columns + allow best_player_size = 'custom'
-- ============================================================
alter table public.games add column if not exists frame_w int;
alter table public.games add column if not exists frame_h int;

alter table public.games drop constraint if exists games_best_player_size_check;
alter table public.games
  add constraint games_best_player_size_check
  check (best_player_size is null or best_player_size in
    ('auto_fit','wide_16_9','classic_4_3','square_1_1','mobile_portrait_9_16','custom'));

-- ============================================================
-- 2. Carry the new framing fields when a working copy is published onto its
--    parent (otherwise an edit would silently drop the creator's custom size).
-- ============================================================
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

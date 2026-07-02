-- GAMESLOP migration 36: track whether a game's cover_url is an AUTO-grabbed frame
-- or a creator's OWN upload, so the draft/edit Thumbnail card can speak honestly —
-- "we grabbed this for you, replace it with your own" vs. leaving a deliberately
-- chosen custom cover alone. There was no way to tell the two apart before (both
-- were just a cover_url), so the card couldn't nudge without risking calling a
-- creator's own art "a default".
--
-- Adds:
--   1. games.cover_is_auto  — null = unknown/none (legacy rows + cleared covers),
--                             true = auto snapshot from ensureCover at serve,
--                             false = creator upload/crop/paste.
--   2. set_game_cover() gains a p_is_auto arg (defaults false, so old 2-arg calls
--      keep working) and writes the flag alongside cover_url; clearing (null url)
--      resets the flag to null.
--
-- No feed-RPC change: the feed only renders the image, not its provenance. The flag
-- carries to working copies + back on publish automatically — getOrCreateRevision
-- copies every non-deny-list column, and publish_revision (00031) is catalog-driven.
--
-- DEPLOY ORDER: apply this BEFORE shipping the client that passes p_is_auto, or the
-- 3-arg call hits the old 2-arg signature and errors.

-- ============================================================
-- 1. The provenance flag
-- ============================================================
alter table public.games
  add column if not exists cover_is_auto boolean;

comment on column public.games.cover_is_auto is
  'Provenance of cover_url: true = auto frame (ensureCover at serve), false = creator upload, null = none/legacy.';

-- ============================================================
-- 2. set_game_cover(): set the flag with the url (owner-only, unchanged authz).
--    Drop the old 2-arg form first so we don't leave an ambiguous overload.
-- ============================================================
drop function if exists public.set_game_cover(uuid, text);

create or replace function public.set_game_cover(p_game uuid, p_url text, p_is_auto boolean default false)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.games g
  set cover_url = p_url,
      -- a cleared cover has no provenance; a set cover records who chose it
      cover_is_auto = case when p_url is null then null else p_is_auto end
  where g.id = p_game
    and g.creator_id = auth.uid()
    and (p_url is null or (p_url like 'https://%' and length(p_url) <= 1000));
$$;

grant execute on function public.set_game_cover(uuid, text, boolean) to authenticated;

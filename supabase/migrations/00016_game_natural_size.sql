-- GAMESLOP migration 16: remember each game's natural pixel size.
--
-- The player can't know a sandboxed game's dimensions until it loads and
-- postMessages them — which is why the frame currently paints a 16:9 placeholder
-- and then SNAPS to the real shape after load. Persisting the measured size lets
-- the player paint at the correct shape on the very first frame (itch.io's
-- "declared dimensions" outcome, but measured automatically instead of typed in).

alter table public.games
  add column if not exists natural_width  int,
  add column if not exists natural_height int;

-- Record a game's measured size.
--   • the creator can always (re)set it — so a draft stays accurate while they
--     iterate on the game,
--   • anyone else can set it only while it's still null — a one-time backfill
--     from the first play of an older game.
-- Values are bounds-checked so a bogus self-report can't store nonsense.
create or replace function public.set_game_natural_size(p_game uuid, p_w int, p_h int)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.games g
  set natural_width = p_w, natural_height = p_h
  where g.id = p_game
    and p_w between 1 and 10000
    and p_h between 1 and 10000
    and (g.natural_width is null or g.creator_id = auth.uid());
$$;

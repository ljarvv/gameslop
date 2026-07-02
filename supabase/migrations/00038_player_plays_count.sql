-- GAMESLOP migration 38: add player_plays to get_profile_stats.
--
-- The profile stats card now shows Creator and Player as two aligned scoreboards,
-- column-for-column: Served↔Played, Plays↔Plays, Playtime↔Playtime, Votes↔Votes,
-- Curses↔Cursed (Comments dropped). The Player "Plays" column is the total number of
-- plays this user has logged (count of play rows) — distinct from "Played", which is
-- the count of DISTINCT games played (p_games_played). It mirrors the creator's
-- total_plays. Computed here (a count over the same plays rows player_playtime sums).
--
-- Additive `create or replace` (same name/args/json shape, one more key — re-declares
-- the full function, carrying the 00037 favorites_count). A new client reading
-- player_plays before this is applied just sees it missing → treated as 0, no error.

create or replace function public.get_profile_stats(profile_id uuid)
returns json
language sql
stable
set search_path = ''
as $$
  select json_build_object(
    'games_posted', (
      select count(*) from public.games g
      where g.creator_id = profile_id and g.status = 'published'
    ),
    'total_plays', (
      select count(*) from public.plays p
      join public.games g on g.id = p.game_id
      where g.creator_id = profile_id and g.status = 'published'
    ),
    'total_playtime_seconds', (
      select coalesce(sum(p.seconds_played), 0) from public.plays p
      join public.games g on g.id = p.game_id
      where g.creator_id = profile_id and g.status = 'published'
    ),
    'total_votes', (
      select count(*) from public.votes v
      join public.games g on g.id = v.game_id
      where g.creator_id = profile_id and g.status = 'published'
    ),
    'cursed_reacts', (
      select count(*) from public.reactions r
      join public.games g on g.id = r.game_id
      where g.creator_id = profile_id and g.status = 'published' and r.kind = 'cursed'
    ),
    'player_playtime_seconds', (
      select coalesce(sum(p.seconds_played), 0) from public.plays p
      where p.player_id = profile_id
    ),
    'player_plays', (
      select count(*) from public.plays p
      where p.player_id = profile_id
    ),
    'achievements_earned', (
      select count(*) from public.user_achievements ua
      where ua.user_id = profile_id
    ),
    'favorites_count', (
      select least(count(*), 100) from public.reactions love
      join public.games g on g.id = love.game_id
      where love.user_id = profile_id and love.kind = 'loved' and g.status = 'published'
    )
  );
$$;

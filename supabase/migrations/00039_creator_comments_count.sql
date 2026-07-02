-- GAMESLOP migration 39: add total_comments (creator side) to get_profile_stats.
--
-- The stats card gains a 6th aligned column: Comments↔Comments — comments RECEIVED
-- on your served games (creator) over comments WRITTEN by you (player, the existing
-- p_comments_made metric). This computes the creator side: total comments across the
-- user's published games (mirrors cursed_reacts/total_votes).
--
-- Additive `create or replace` (re-declares the full function, carrying 00037
-- favorites_count + 00038 player_plays). A new client reading total_comments before
-- this is applied just sees it missing → treated as 0, no error.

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
    'total_comments', (
      select count(*) from public.comments c
      join public.games g on g.id = c.game_id
      where g.creator_id = profile_id and g.status = 'published'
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

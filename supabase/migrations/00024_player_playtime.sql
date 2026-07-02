-- GAMESLOP migration 24: add player-side playtime to profile stats.
--
-- The profile shows two stat blocks now. Playtime appears on both, meaning
-- different things — so we compute both server-side (summing seconds_played):
--   total_playtime_seconds  — time OTHERS spent on this user's games (Creator)
--   player_playtime_seconds — time THIS user spent playing games   (Player)
-- A user's total playtime is a SUM over potentially thousands of play rows, so
-- it belongs here, not a client-side fetch-and-add.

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
    'achievements_earned', (
      select count(*) from public.user_achievements ua
      where ua.user_id = profile_id
    )
  );
$$;

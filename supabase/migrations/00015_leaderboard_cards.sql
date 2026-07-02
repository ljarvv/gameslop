-- GAMESLOP migration 15: richer creator board
--
-- A NEW function get_creator_board() — a superset of get_creator_leaderboard()
-- for the rankings UI. Kept separate so the original (used by get_board_leaders,
-- get_user_metrics, and snapshot_leaderboards) keeps its exact signature.
--
-- Adds per creator: total_plays, achievements earned, their PINNED trophy codes
-- (their chosen flex), and their signature game (top game by score in the
-- window) so the card can show what actually earned them the rank.

create or replace function public.get_creator_board(
  p_sort text default 'top',
  p_timeframe text default 'all'
)
returns table (
  creator_id uuid,
  username text,
  display_name text,
  avatar_url text,
  best_score bigint,
  total_playtime_seconds bigint,
  best_cursed bigint,
  total_plays bigint,
  games_count bigint,
  ach_count bigint,
  pinned_codes text[],
  sig_slug text,
  sig_title text
)
language sql
stable
set search_path = ''
as $$
  with win as (
    select case
      when p_timeframe = 'today' then now() - interval '1 day'
      when p_timeframe = 'week'  then now() - interval '7 days'
      when p_timeframe = 'month' then now() - interval '30 days'
      when p_timeframe = 'year'  then now() - interval '365 days'
      else '-infinity'::timestamptz
    end as since
  ),
  per_game as (
    select
      g.id, g.creator_id, g.slug, g.title,
      coalesce((select sum(v.value) from public.votes v
        where v.game_id = g.id and v.created_at >= w.since), 0) as score,
      coalesce((select sum(p.seconds_played) from public.plays p
        where p.game_id = g.id and p.created_at >= w.since), 0) as playtime,
      coalesce((select count(*) from public.reactions r
        where r.game_id = g.id and r.kind = 'cursed' and r.created_at >= w.since), 0) as cursed,
      coalesce((select count(*) from public.plays p
        where p.game_id = g.id and p.created_at >= w.since), 0) as plays
    from public.games g
    cross join win w
    where g.status = 'published'
  ),
  sig as (  -- each creator's signature game = their highest-scoring one
    select distinct on (creator_id) creator_id, slug, title
    from per_game
    order by creator_id, score desc, plays desc
  ),
  agg as (
    select
      pr.id, pr.username, pr.display_name, pr.avatar_url,
      coalesce(max(pg.score), 0)::bigint           as best_score,
      coalesce(sum(pg.playtime), 0)::bigint        as total_playtime_seconds,
      coalesce(max(pg.cursed), 0)::bigint          as best_cursed,
      coalesce(sum(pg.plays), 0)::bigint           as total_plays,
      count(pg.id)::bigint                          as games_count
    from public.profiles pr
    join per_game pg on pg.creator_id = pr.id
    group by pr.id, pr.username, pr.display_name, pr.avatar_url
  )
  select
    a.id, a.username, a.display_name, a.avatar_url,
    a.best_score, a.total_playtime_seconds, a.best_cursed, a.total_plays, a.games_count,
    (select count(*) from public.user_achievements ua where ua.user_id = a.id)::bigint,
    (select array_agg(ac.code order by ac.sort)
       from public.user_achievements ua
       join public.achievements ac on ac.id = ua.achievement_id
       where ua.user_id = a.id and ua.pinned),
    s.slug, s.title
  from agg a
  left join sig s on s.creator_id = a.id
  order by
    case when p_sort = 'top'      then a.best_score end desc nulls last,
    case when p_sort = 'playtime' then a.total_playtime_seconds end desc nulls last,
    case when p_sort = 'cursed'   then a.best_cursed end desc nulls last,
    a.username asc
  limit 100;
$$;

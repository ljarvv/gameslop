-- GAMESLOP migration 41: rank the creator board by TOTALS across all a creator's
-- games, not by their single best game.
--
-- Before (mig 15/40): Most Beloved ranked by best_score = MAX per-game net votes,
-- Most Cursed by best_cursed = MAX per-game cursed count; only playtime was a sum.
-- So one standout game defined a creator's whole rank.
--
-- After: every board ranks by a TOTAL across the creator's PUBLISHED games —
--   Most Beloved  → SUM over games of GREATEST(net_votes, 0)
--   Most Playtime → SUM of playtime seconds                       (unchanged)
--   Most Cursed   → SUM of cursed reactions across all games
-- The displayed number on each row now equals its ranking total.
--
-- The "beloved" rule (the only subtle one): a game's downvotes still net out
-- WITHIN that game, but a net-NEGATIVE game contributes 0 — it never subtracts
-- from the creator's total. A flop can't drag you down (a creator could just
-- delete it anyway), but a divisive-yet-net-positive game still counts its real
-- net. This is per-game flooring: SUM(GREATEST(score, 0)), NOT MAX(0, SUM(score)).
--
-- The "signature game" cover (mig 40) is unchanged: still the creator's single
-- best game ON that board's metric (best-voted / most-played / most-cursed) — we
-- RANK by total but SHOWCASE the standout.
--
-- Column names best_score / best_cursed are KEPT (they now hold totals) so the
-- RPC signature + frontend type don't churn; only the aggregation changed. Plain
-- create-or-replace (same return type). get_creator_board feeds ONLY the rankings
-- UI, so this does not touch achievements/metrics (those use other functions).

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
  sig as (  -- each creator's signature game = their best game ON THE ACTIVE BOARD
    select distinct on (creator_id) creator_id, slug, title
    from per_game
    order by
      creator_id,
      (case
         when p_sort = 'playtime' then playtime
         when p_sort = 'cursed'   then cursed
         else score
       end) desc,
      score desc,
      plays desc
  ),
  agg as (
    select
      pr.id, pr.username, pr.display_name, pr.avatar_url,
      -- Most Beloved: total net votes, with net-negative games floored to 0 so a
      -- flop never subtracts (per-game GREATEST, then SUM).
      coalesce(sum(greatest(pg.score, 0)), 0)::bigint  as best_score,
      coalesce(sum(pg.playtime), 0)::bigint            as total_playtime_seconds,
      -- Most Cursed: total cursed reactions across every game (counts are >= 0).
      coalesce(sum(pg.cursed), 0)::bigint              as best_cursed,
      coalesce(sum(pg.plays), 0)::bigint               as total_plays,
      count(pg.id)::bigint                             as games_count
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

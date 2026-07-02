-- GAMESLOP migration 45: tie-break by total plays (final ranking polish)
--
-- Ties on a board's headline metric were broken alphabetically (username asc). This
-- makes the tie-break MEANINGFUL: after the metric, the creator whose games were
-- PLAYED by more people ranks higher (total_plays desc); username asc stays only as
-- the final deterministic backstop for an exact metric+plays tie. Rationale: total
-- plays = real audience reach behind the score -- logical for all three boards (more
-- reach behind the same votes / time / curses), hardest to game (a single idle tab
-- cannot inflate the play COUNT the way it can inflate playtime seconds), and keeps
-- "#1" identical across the board, achievements, and badges.
--
-- Coherent across all three ranking paths. (2) and (3) are repointed off
-- get_creator_leaderboard onto get_creator_board (which exposes total_plays);
-- get_creator_leaderboard is therefore now UNUSED/deprecated -- left in place
-- (harmless) rather than dropped. Grant-only re-sync at the end (never revokes).
--
-- Bodies are the CURRENT ones (get_creator_board mig 41, get_user_metrics +
-- get_board_leaders mig 44) reproduced verbatim with ONLY the tie-break/source
-- changes (patched programmatically + reverse-diff-verified).

-- 1. get_creator_board (displayed board): metric -> total_plays -> username.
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
    a.total_plays desc, a.username asc
  limit 100;
$$;

-- 2. get_user_metrics: c_best_rank ranks via get_creator_board with the same
--    metric -> total_plays -> username order (so achievement #1 == displayed #1).
create or replace function public.get_user_metrics(p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with cg as (  -- one row per published game the user authored
    select
      g.id, g.published_at,
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score,
      (select count(*) from public.comments c where c.game_id = g.id) as comments,
      (select count(*) from public.shares s where s.game_id = g.id) as shares,
      (select coalesce(avg(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as avg_session,
      (select count(*) from public.plays p
        where p.game_id = g.id and g.published_at is not null
          and p.created_at > g.published_at + interval '7 days') as late_plays,
      (select count(*) from (
        select p.player_id from public.plays p
        where p.game_id = g.id and p.player_id is not null
        group by p.player_id having count(*) >= 2
      ) rp) as repeat_players
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ),
  cg_avg as (select coalesce(max(avg_session), 0) as best_avg from cg where plays >= 5),
  rnk as (
    select min(r) as best from (
      select row_number() over (order by best_score desc, total_plays desc, username asc) r, creator_id
        from public.get_creator_board('top', 'all')
      union all
      select row_number() over (order by total_playtime_seconds desc, total_plays desc, username asc), creator_id
        from public.get_creator_board('playtime', 'all')
      union all
      select row_number() over (order by best_cursed desc, total_plays desc, username asc), creator_id
        from public.get_creator_board('cursed', 'all')
    ) s
    where s.creator_id = p_user
  ),
  weeks as (
    select distinct date_trunc('week', published_at)::date as wk
    from public.games
    where creator_id = p_user and status = 'published' and published_at is not null
  ),
  week_streak as (
    -- gaps-and-islands: consecutive weeks share a constant (wk - n*7) anchor
    select coalesce(max(cnt), 0) as longest from (
      select count(*) as cnt from (
        select wk, (wk - ((row_number() over (order by wk))::int * 7)) as grp from weeks
      ) s group by grp
    ) t
  ),
  throne as (
    select count(distinct date_trunc('hour', captured_at)) as hours
    from public.leaderboard_snapshots where creator_id = p_user and rank = 1
  )
  select jsonb_build_object(
    -- creator: core
    'c_games',             (select count(*) from cg),
    'c_best_score',        (select coalesce(max(score), 0) from cg),
    'c_best_plays',        (select coalesce(max(plays), 0) from cg),
    'c_total_playtime',    (select coalesce(sum(pt), 0) from cg),
    'c_best_cursed',       (select coalesce(max(cursed), 0) from cg),
    -- creator: combos (same-game triple-gates — full Common→Mythic ladder)
    'c_combo_house',       (select case when bool_or(plays >= 100  and score >= 10  and cursed >= 10)  then 1 else 0 end from cg),
    'c_combo_local',       (select case when bool_or(plays >= 200  and score >= 25  and cursed >= 25)  then 1 else 0 end from cg),
    'c_combo_disaster',    (select case when bool_or(plays >= 500  and score >= 50  and cursed >= 50)  then 1 else 0 end from cg),
    'c_combo_abomination', (select case when bool_or(plays >= 1000 and score >= 100 and cursed >= 100) then 1 else 0 end from cg),
    'c_combo_masterpiece', (select case when bool_or(plays >= 5000 and score >= 250 and cursed >= 250) then 1 else 0 end from cg),
    'c_best_rank',         coalesce((select best from rnk), 9999),
    -- creator: phase 2
    'c_best_comments',     (select coalesce(max(comments), 0) from cg),
    'c_best_shares',       (select coalesce(max(shares), 0) from cg),
    'c_best_avg_session',  (select best_avg from cg_avg),
    'c_late_bloomer',      (select case when bool_or(late_plays >= 10) then 1 else 0 end from cg),
    'c_cult_following',    (select coalesce(max(repeat_players), 0) from cg),
    'c_weeks_streak',      (select longest from week_streak),
    'c_throne_hours',      (select hours from throne),
    -- player
    'p_games_played',      (select count(distinct pl.game_id) from public.plays pl where pl.player_id = p_user),
    'p_votes_cast',        (select count(*) from public.votes v where v.voter_id = p_user),
    'p_cursed_given',      (select count(*) from public.reactions r where r.user_id = p_user and r.kind = 'cursed'),
    'p_comments_made',     (select count(*) from public.comments c where c.author_id = p_user),
    'p_scout',             (select case when bool_or(
                              (select coalesce(sum(v2.value), 0) from public.votes v2
                                 where v2.game_id = uv.game_id and v2.created_at <= uv.created_at) < 10
                              and (select coalesce(sum(v3.value), 0) from public.votes v3
                                 where v3.game_id = uv.game_id) >= 100) then 1 else 0 end
                            from public.votes uv where uv.voter_id = p_user and uv.value = 1),
    'p_prophet',           (select case when bool_or(
                              (select count(*) from public.plays p2
                                 where p2.game_id = uv.game_id and p2.created_at <= uv.created_at) < 100
                              and (select count(*) from public.plays p3
                                 where p3.game_id = uv.game_id) >= 1000) then 1 else 0 end
                            from public.votes uv where uv.voter_id = p_user and uv.value = 1)
  );
$$;

-- 3. get_board_leaders: the 'currently topping' badges, same order.
create or replace function public.get_board_leaders()
returns table (
  top_creator uuid,
  playtime_creator uuid,
  cursed_creator uuid
)
language sql
stable
set search_path = ''
as $$
  select
    (select creator_id from public.get_creator_board('top', 'all')
       where best_score > 0 order by best_score desc, total_plays desc, username asc limit 1),
    (select creator_id from public.get_creator_board('playtime', 'all')
       where total_playtime_seconds > 0 order by total_playtime_seconds desc, total_plays desc, username asc limit 1),
    (select creator_id from public.get_creator_board('cursed', 'all')
       where best_cursed > 0 order by best_cursed desc, total_plays desc, username asc limit 1);
$$;

-- 4. Re-sync so any tie-resolved rank is reflected now (grant-only / idempotent).
do $do$
declare
  u record;
begin
  for u in select id from public.profiles loop
    perform public.sync_achievements(u.id);
  end loop;
end
$do$;

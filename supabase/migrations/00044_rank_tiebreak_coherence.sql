-- GAMESLOP migration 44: deterministic tie-break for creator rank (final coherence)
--
-- Migrations 41-43 made every "who is #1" path rank by the same TOTALS. This closes
-- the last sliver: on an EXACT total tie, the achievement rank (get_user_metrics)
-- and the "currently topping" pick (get_board_leaders) lacked the "username asc"
-- tie-break that the displayed board (get_creator_board / get_creator_leaderboard)
-- uses, so a tie could credit a different creator than the board shows. We add that
-- same tie-break to both so ALL rankings agree even on ties.
--
-- These two function bodies are the CURRENT ones (get_user_metrics from migration
-- 25, get_board_leaders from migration 6) reproduced verbatim with ONLY the ORDER BY
-- tie-break added (constructed by extracting + patching the originals, so no hand
-- transcription). Grant-only: sync_achievements never deletes, so the re-sync at the
-- end can only award a tie-resolved #1, never revoke.

-- 1. get_user_metrics: add the "username asc" tie-break to the three rnk CTE windows
--    so c_best_rank resolves ties the same way the board does.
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
      select row_number() over (order by best_score desc, username asc) r, creator_id
        from public.get_creator_leaderboard('top', 'all')
      union all
      select row_number() over (order by total_playtime_seconds desc, username asc), creator_id
        from public.get_creator_leaderboard('playtime', 'all')
      union all
      select row_number() over (order by best_cursed desc, username asc), creator_id
        from public.get_creator_leaderboard('cursed', 'all')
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

-- 2. get_board_leaders: explicit ORDER BY (was relying on the inlined function's
--    LIMIT-without-outer-ORDER-BY) so the top-1 pick is deterministic + board-aligned.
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
    (select creator_id from public.get_creator_leaderboard('top', 'all')
       where best_score > 0 order by best_score desc, username asc limit 1),
    (select creator_id from public.get_creator_leaderboard('playtime', 'all')
       where total_playtime_seconds > 0 order by total_playtime_seconds desc, username asc limit 1),
    (select creator_id from public.get_creator_leaderboard('cursed', 'all')
       where best_cursed > 0 order by best_cursed desc, username asc limit 1);
$$;

-- 3. Re-sync so any tie-resolved #1 is credited now (grant-only / idempotent).
do $do$
declare
  u record;
begin
  for u in select id from public.profiles loop
    perform public.sync_achievements(u.id);
  end loop;
end
$do$;

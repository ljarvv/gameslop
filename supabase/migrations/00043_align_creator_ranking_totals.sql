-- GAMESLOP migration 43: one creator-ranking definition (full coherence)
--
-- Migration 41 changed the DISPLAYED board (get_creator_board) to rank by TOTALS
-- (Most Beloved = Σ per-game net votes floored at 0; Most Cursed = Σ cursed), but
-- the base ranking function get_creator_leaderboard() still used the old
-- single-best-game logic (max(score) / max(cursed)). Everything that judges
-- "who's #1" for ACHIEVEMENTS read that stale ranking:
--   • c_best_rank  → the Leaderboard achievements (On the Board … Top of the Slop)
--   • get_board_leaders() → the "currently topping" badges
-- (Reign's snapshot was already aligned in migration 42.)
--
-- This makes get_creator_leaderboard rank IDENTICALLY to get_creator_board, so the
-- whole app has ONE notion of creator rank. Only the aggregation changes; the
-- signature/columns are unchanged, so all callers keep working untouched.
--
-- SAFETY: sync_achievements() only ever INSERTs (… on conflict do nothing) — it
-- never deletes. So realigning c_best_rank can only GRANT newly-qualifying
-- Leaderboard achievements, NEVER revoke an earned one. Worst case is that both an
-- old best-game-#1 and the new total-#1 end up holding "Top of the Slop" — additive
-- only, no clawbacks. (NOTE: get_creator_leaderboard is NOT called by the frontend
-- directly — only get_board_leaders + get_user_metrics consume it — so changing its
-- returned best_score/best_cursed values is internal-only.)

-- ============================================================
-- 1. Rank by totals (matching get_creator_board): Most Beloved = Σ greatest(net,0),
--    Most Cursed = Σ cursed, Playtime = Σ seconds (already was). Per-game flooring
--    keeps the original anti-farm intent — a net-negative game contributes 0.
-- ============================================================
create or replace function public.get_creator_leaderboard(
  p_sort text default 'top',
  p_timeframe text default 'all'
)
returns table (
  creator_id uuid,
  username text,
  display_name text,
  avatar_url text,
  best_score bigint,            -- now TOTAL beloved (Σ greatest(net,0)), not max single game
  total_playtime_seconds bigint,
  best_cursed bigint,           -- now TOTAL cursed (Σ), not max single game
  games_count bigint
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
      g.id,
      g.creator_id,
      coalesce((select sum(v.value) from public.votes v
        where v.game_id = g.id and v.created_at >= w.since), 0) as score,
      coalesce((select sum(p.seconds_played) from public.plays p
        where p.game_id = g.id and p.created_at >= w.since), 0) as playtime,
      coalesce((select count(*) from public.reactions r
        where r.game_id = g.id and r.kind = 'cursed' and r.created_at >= w.since), 0) as cursed
    from public.games g
    cross join win w
    where g.status = 'published'
  )
  select
    pr.id,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    coalesce(sum(greatest(pg.score, 0)), 0)::bigint,
    coalesce(sum(pg.playtime), 0)::bigint,
    coalesce(sum(pg.cursed), 0)::bigint,
    count(pg.id)::bigint
  from public.profiles pr
  join per_game pg on pg.creator_id = pr.id
  group by pr.id, pr.username, pr.display_name, pr.avatar_url
  order by
    case when p_sort = 'top'      then coalesce(sum(greatest(pg.score, 0)), 0) end desc nulls last,
    case when p_sort = 'playtime' then coalesce(sum(pg.playtime), 0) end desc nulls last,
    case when p_sort = 'cursed'   then coalesce(sum(pg.cursed), 0) end desc nulls last,
    pr.username asc
  limit 100;
$$;

-- ============================================================
-- 2. Re-sync every user so the realigned c_best_rank takes effect immediately
--    (grants any newly-qualifying Leaderboard achievement now, rather than lazily
--    on each user's next profile load). Grant-only + idempotent, so it's safe.
-- ============================================================
do $do$
declare
  u record;
begin
  for u in select id from public.profiles loop
    perform public.sync_achievements(u.id);
  end loop;
end
$do$;

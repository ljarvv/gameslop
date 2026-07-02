-- GAMESLOP migration 42: fix reign achievements (snapshot cron + ranking)
--
-- TWO problems were making the "reign" achievements (the c_throne_hours ladder:
-- Touched the Crown 1h → Warming the Throne 6h → Held the Throne 24h → Long Live
-- the Slop 168h → Slop Dynasty 720h, all measuring cumulative hours at #1)
-- impossible to progress:
--
--   1. The leaderboard_snapshots table was EMPTY — the hourly snapshot cron was
--      never scheduled, because migration 13 only schedules it when pg_cron is
--      already enabled (and it wasn't). No snapshots → c_throne_hours is always 0
--      → reign never advances for anyone. (The old top-10 "Slop Monument" /
--      c_top10_days was removed in migration 25; only rank=1 matters now, but we
--      still record the top 25 per board for future-proofing.)
--
--   2. snapshot_leaderboards() ranked "#1" via get_creator_leaderboard(), which
--      still uses the PRE-migration-41 logic (best single game, max(score)). The
--      displayed board now ranks by TOTALS (migration 41). So reign would have
--      credited a different #1 than players see. We repoint the snapshot to
--      get_creator_board() so reign matches the board exactly.
--
-- SCOPE: reign only. c_best_rank (Leaderboard achievements) and get_board_leaders
-- are intentionally LEFT on the old ranking here — aligning those can grant/revoke
-- already-earned achievements, so it's a separate, opt-in decision.
--
-- PREREQUISITE (do this FIRST, in the dashboard): Database → Extensions → enable
-- "pg_cron". THEN apply this migration. The DO block at the bottom schedules the
-- hourly job (idempotent — re-running just updates it) and the final statement
-- seeds the first snapshot immediately so the table isn't empty until the next :00.

-- ============================================================
-- 1. Rank snapshots by the SAME total-based logic the board displays
--    (get_creator_board, migration 41) instead of the old per-game-best one.
--    Only the source function changed vs migration 13; structure is identical.
-- ============================================================
create or replace function public.snapshot_leaderboards()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ts timestamptz := now();
begin
  insert into public.leaderboard_snapshots (captured_at, board, creator_id, rank)
  select ts, 'top', creator_id, rnk from (
    select creator_id, row_number() over (order by best_score desc) rnk
    from public.get_creator_board('top', 'all') where best_score > 0
  ) s where rnk <= 25;

  insert into public.leaderboard_snapshots (captured_at, board, creator_id, rank)
  select ts, 'playtime', creator_id, rnk from (
    select creator_id, row_number() over (order by total_playtime_seconds desc) rnk
    from public.get_creator_board('playtime', 'all') where total_playtime_seconds > 0
  ) s where rnk <= 25;

  insert into public.leaderboard_snapshots (captured_at, board, creator_id, rank)
  select ts, 'cursed', creator_id, rnk from (
    select creator_id, row_number() over (order by best_cursed desc) rnk
    from public.get_creator_board('cursed', 'all') where best_cursed > 0
  ) s where rnk <= 25;
end;
$$;

-- ============================================================
-- 2. (Re)schedule the hourly snapshot. Only fires if pg_cron is enabled — enable
--    it FIRST (see prerequisite above), otherwise this just prints a notice and
--    you must re-run this block afterwards. cron.schedule on an existing job name
--    updates it, so this is safe to re-run.
-- ============================================================
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'gameslop-snapshot-leaderboards',
      '0 * * * *',
      $cron$select public.snapshot_leaderboards();$cron$
    );
  else
    raise notice 'pg_cron NOT enabled — enable it (Database > Extensions > pg_cron), then re-run this DO block to schedule the hourly snapshot.';
  end if;
end
$do$;

-- ============================================================
-- 3. Seed the first snapshot right now, so reign starts accruing immediately for
--    whoever is currently #1 rather than waiting for the next top-of-hour run.
-- ============================================================
select public.snapshot_leaderboards();

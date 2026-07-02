-- GAMESLOP migration 49: keep achievements CURRENT for non-self-visitors.
--
-- Migration 48's note + the perf work made client-side sync_achievements OWNER-ONLY (it
-- recomputes the whole creators leaderboard 3× and writes, so running it for every visitor
-- of every profile was the page's biggest cost). That gives the OWNER an instant award +
-- celebration on their own visit, but a creator's achievements (many of which are driven by
-- OTHER people's plays/votes/curses/comments on their games) would otherwise only refresh
-- when the creator personally opens their own profile — so third-party viewers saw a stale
-- trophy count.
--
-- Fix: award achievements for EVERYONE on a schedule, in the background, independent of who
-- visits. This is the same all-profiles loop the migration apply-time DO-blocks already run
-- (00043-00046), now wrapped in a function and scheduled every 15 minutes. It never touches
-- a page load, so the per-visitor cost stays removed while awards stay current site-wide.
--
-- Cadence: every 15 minutes, so a creator's awards refresh site-wide within ~15 min of
-- crossing a threshold — current for everyone, not just the creator. (Reign/throne are
-- still effectively hourly since they ride the :00 leaderboard snapshot from 00042; the
-- other ~25 achievements update every 15 min.) Tuning: raise to '0 * * * *' for less load,
-- or lower further for snappier awards. As the catalog grows, narrow the loop to
-- recently-active creators or adopt the rank-from-snapshot optimization (so each
-- sync_achievements stops recomputing the global creators board live).

-- 1. Award every user's achievements in one pass. SECURITY DEFINER like sync_achievements
--    (it writes user_achievements); grant-only / idempotent (sync_achievements only ever
--    INSERTs ... ON CONFLICT DO NOTHING).
create or replace function public.sync_all_achievements()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
begin
  for u in select id from public.profiles loop
    perform public.sync_achievements(u.id);
  end loop;
end;
$$;

-- 2. Schedule it every 15 minutes. Only fires if pg_cron is enabled (it is, as of
--    2026-06-26 — see the reign snapshot cron in 00042). cron.schedule on an existing job
--    name updates it, so this is safe to re-run. If pg_cron ever isn't enabled, this just
--    prints a notice and you re-run this DO block after enabling it.
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'gameslop-sync-achievements',
      '*/15 * * * *',
      $cron$select public.sync_all_achievements();$cron$
    );
  else
    raise notice 'pg_cron NOT enabled — enable it (Database > Extensions > pg_cron), then re-run this DO block to schedule the hourly achievement sync.';
  end if;
end
$do$;

-- 3. Run it once now so awards are current the moment this migration is applied (don't
--    wait for the first cron tick).
select public.sync_all_achievements();

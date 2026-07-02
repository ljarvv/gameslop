-- GAMESLOP migration 13: Phase-2 infrastructure
--
-- New plumbing the Phase-2 achievements need:
--   1. shares             — logged share-intents (Passed Around, Group Chat Escapee)
--   2. leaderboard_snapshots + an hourly pg_cron job — so "reign" achievements
--      (Held the Throne, Slop Monument) can accrue over time.
-- The metrics that read these tables are added in migration 14.

-- ============================================================
-- 1. Shares. Only authenticated shares are logged (guests can still share —
--    we just don't count what we can't dedupe). One row per (game, user) so a
--    user can't inflate a creator's count by re-sharing.
-- ============================================================
create table if not exists public.shares (
  id         uuid primary key default gen_random_uuid(),
  game_id    uuid not null references public.games (id) on delete cascade,
  sharer_id  uuid not null references public.profiles (id) on delete cascade,
  channel    text,
  created_at timestamptz not null default now(),
  unique (game_id, sharer_id)
);

alter table public.shares enable row level security;

create policy "Shares are viewable by everyone"
  on public.shares for select using (true);
-- no insert policy: writes go through record_share() (security definer) so the
-- sharer is always the authenticated caller and can't be spoofed.

create or replace function public.record_share(p_game uuid, p_channel text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return; -- guests share freely, but it isn't tallied
  end if;
  insert into public.shares (game_id, sharer_id, channel)
  values (p_game, auth.uid(), p_channel)
  on conflict (game_id, sharer_id) do nothing;
end;
$$;

-- ============================================================
-- 2. Leaderboard snapshots. Each run records the current top 25 of each board.
--    "Reign" achievements read continuity/duration out of this history.
-- ============================================================
create table if not exists public.leaderboard_snapshots (
  id          bigint generated always as identity primary key,
  captured_at timestamptz not null default now(),
  board       text not null,   -- 'top' | 'playtime' | 'cursed'
  creator_id  uuid not null,
  rank        int  not null
);

create index if not exists lb_snap_creator_idx
  on public.leaderboard_snapshots (creator_id, captured_at);

alter table public.leaderboard_snapshots enable row level security;

create policy "Snapshots are viewable by everyone"
  on public.leaderboard_snapshots for select using (true);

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
    from public.get_creator_leaderboard('top', 'all') where best_score > 0
  ) s where rnk <= 25;

  insert into public.leaderboard_snapshots (captured_at, board, creator_id, rank)
  select ts, 'playtime', creator_id, rnk from (
    select creator_id, row_number() over (order by total_playtime_seconds desc) rnk
    from public.get_creator_leaderboard('playtime', 'all') where total_playtime_seconds > 0
  ) s where rnk <= 25;

  insert into public.leaderboard_snapshots (captured_at, board, creator_id, rank)
  select ts, 'cursed', creator_id, rnk from (
    select creator_id, row_number() over (order by best_cursed desc) rnk
    from public.get_creator_leaderboard('cursed', 'all') where best_cursed > 0
  ) s where rnk <= 25;
end;
$$;

-- ============================================================
-- 3. Schedule the snapshot hourly via pg_cron, if it's enabled.
--    pg_cron must be turned on first: Supabase dashboard → Database →
--    Extensions → enable "pg_cron". If it isn't on yet, this block just prints
--    a notice; re-run this statement after enabling it.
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
    raise notice 'pg_cron not enabled — enable it (Database > Extensions), then re-run this DO block to schedule snapshots.';
  end if;
end
$do$;

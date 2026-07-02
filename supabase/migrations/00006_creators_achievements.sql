-- GAMESLOP migration 6: creator leaderboard & achievements (Prompt 4)

-- ============================================================
-- 1. Creator leaderboard
--    playtime = summed across all the creator's games (total engagement)
--    votes    = BEST single game's net votes (can't farm rank by spamming)
--    cursed   = BEST single game's cursed count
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
  best_score bigint,
  total_playtime_seconds bigint,
  best_cursed bigint,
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
    coalesce(max(pg.score), 0)::bigint,
    coalesce(sum(pg.playtime), 0)::bigint,
    coalesce(max(pg.cursed), 0)::bigint,
    count(pg.id)::bigint
  from public.profiles pr
  join per_game pg on pg.creator_id = pr.id
  group by pr.id, pr.username, pr.display_name, pr.avatar_url
  order by
    case when p_sort = 'top' then coalesce(max(pg.score), 0) end desc nulls last,
    case when p_sort = 'playtime' then coalesce(sum(pg.playtime), 0) end desc nulls last,
    case when p_sort = 'cursed' then coalesce(max(pg.cursed), 0) end desc nulls last,
    pr.username asc
  limit 100;
$$;

-- ============================================================
-- 2. All-time board leaders (for the "currently topping" badges).
--    Only counts as a leader if the metric is actually > 0.
-- ============================================================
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
       where best_score > 0 limit 1),
    (select creator_id from public.get_creator_leaderboard('playtime', 'all')
       where total_playtime_seconds > 0 limit 1),
    (select creator_id from public.get_creator_leaderboard('cursed', 'all')
       where best_cursed > 0 limit 1);
$$;

-- ============================================================
-- 3. Achievements — seed the catalog (funny, on-brand, real signals)
-- ============================================================
insert into public.achievements (code, name, description) values
  ('first_serve',     'Fry Cook',        'Served your first game.'),
  ('line_cook',       'Line Cook',       'Served five games.'),
  ('crowd_pleaser',   'Crowd Pleaser',   'A game hit 1,000 plays.'),
  ('time_vampire',    'Time Vampire',    '1,000 hours played across your games.'),
  ('cursed_chef',     'Cursed Chef',     'Cooked up a properly cursed game (10+ skulls).'),
  ('top_of_slop',     'Top of the Slop', 'Reached #1 on a leaderboard.'),
  ('certified_fresh', 'Certified Fresh', 'A game climbed past +100 votes.'),
  ('acquired_taste',  'Acquired Taste',  'A game sank to -5 votes. Slop happens.'),
  ('house_special',   'House Special',   'One game with 100+ plays, +10 votes, and a curse on it.')
on conflict (code) do nothing;

-- ============================================================
-- 4. Award achievements from real data (idempotent, server-side only).
-- ============================================================
create or replace function public.sync_achievements(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_games int;
  v_max_plays bigint;
  v_total_pt bigint;
  v_max_cursed bigint;
  v_max_score bigint;
  v_min_score bigint;
  v_house boolean;
  v_top boolean;
  leaders record;
  earned text[] := '{}';
begin
  select count(*) into v_games
  from public.games g
  where g.creator_id = p_user and g.status = 'published';

  select
    coalesce(max(pc.plays), 0),
    coalesce(sum(pc.pt), 0),
    coalesce(max(pc.cursed), 0),
    coalesce(max(pc.score), 0),
    coalesce(min(pc.score), 0),
    coalesce(bool_or(pc.plays >= 100 and pc.score >= 10 and pc.cursed >= 1), false)
  into v_max_plays, v_total_pt, v_max_cursed, v_max_score, v_min_score, v_house
  from (
    select
      g.id,
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ) pc;

  select * into leaders from public.get_board_leaders();
  v_top := (leaders.top_creator = p_user
         or leaders.playtime_creator = p_user
         or leaders.cursed_creator = p_user);

  if v_games >= 1 then earned := array_append(earned, 'first_serve'); end if;
  if v_games >= 5 then earned := array_append(earned, 'line_cook'); end if;
  if v_max_plays >= 1000 then earned := array_append(earned, 'crowd_pleaser'); end if;
  if v_total_pt >= 3600000 then earned := array_append(earned, 'time_vampire'); end if;
  if v_max_cursed >= 10 then earned := array_append(earned, 'cursed_chef'); end if;
  if v_max_score >= 100 then earned := array_append(earned, 'certified_fresh'); end if;
  if v_min_score <= -5 then earned := array_append(earned, 'acquired_taste'); end if;
  if v_house then earned := array_append(earned, 'house_special'); end if;
  if v_top then earned := array_append(earned, 'top_of_slop'); end if;

  insert into public.user_achievements (user_id, achievement_id)
  select p_user, a.id
  from public.achievements a
  where a.code = any(earned)
  on conflict do nothing;
end;
$$;

-- GAMESLOP migration 8: private preview-before-publish flow (Prompt 5)
-- Games are now created as 'draft' and only become public after the creator
-- previews them and chooses player size + device optimization.
--
-- Written idempotently (safe to re-run / finish a partial apply).

-- ============================================================
-- 1. status: add 'draft', make it the default for new games
-- ============================================================
alter table public.games drop constraint if exists games_status_check;
alter table public.games
  add constraint games_status_check
  check (status in ('draft', 'published', 'unpublished', 'removed'));
alter table public.games alter column status set default 'draft';

-- ============================================================
-- 2. preview settings columns (add if missing)
-- ============================================================
alter table public.games add column if not exists best_player_size text;
alter table public.games add column if not exists device_optimization text;
alter table public.games add column if not exists best_orientation text;
alter table public.games add column if not exists previewed_at timestamptz;
alter table public.games add column if not exists published_at timestamptz;

-- value checks (drop+add so they're re-runnable and match the final shape list)
alter table public.games drop constraint if exists games_best_player_size_check;
alter table public.games
  add constraint games_best_player_size_check
  check (best_player_size is null or best_player_size in
    ('auto_fit','wide_16_9','classic_4_3','square_1_1','mobile_portrait_9_16'));

alter table public.games drop constraint if exists games_device_optimization_check;
alter table public.games
  add constraint games_device_optimization_check
  check (device_optimization is null or device_optimization in
    ('desktop','mobile','desktop_and_mobile'));

alter table public.games drop constraint if exists games_best_orientation_check;
alter table public.games
  add constraint games_best_orientation_check
  check (best_orientation is null or best_orientation in ('landscape','portrait','any'));

-- Backfill existing published games with sensible defaults so badges/filters
-- work and they aren't hidden by the new compatibility filter.
update public.games
  set device_optimization = coalesce(device_optimization, 'desktop_and_mobile'),
      best_player_size     = coalesce(best_player_size, 'auto_fit'),
      best_orientation     = coalesce(best_orientation, 'any'),
      published_at         = coalesce(published_at, created_at),
      previewed_at         = coalesce(previewed_at, created_at)
  where status = 'published';

-- ============================================================
-- 3. Profile stats: count only PUBLISHED games (drafts don't contribute)
-- ============================================================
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
    'achievements_earned', (
      select count(*) from public.user_achievements ua
      where ua.user_id = profile_id
    )
  );
$$;

-- ============================================================
-- 4. Feed: return preview settings + add a device-compatibility filter
--    p_device: 'all' | 'desktop' | 'mobile'
-- ============================================================
drop function if exists public.get_games_feed(text, text);
drop function if exists public.get_games_feed(text, text, text);

create function public.get_games_feed(
  p_sort text default 'hot',
  p_timeframe text default 'all',
  p_device text default 'all'
)
returns table (
  id uuid,
  creator_id uuid,
  title text,
  slug text,
  description text,
  source_type text,
  code text,
  external_url text,
  created_at timestamptz,
  creator_username text,
  creator_display_name text,
  creator_avatar_url text,
  device_optimization text,
  best_player_size text,
  best_orientation text,
  score bigint,
  play_count bigint,
  playtime_seconds bigint,
  cursed_count bigint
)
language sql
stable
set search_path = ''
as $$
  with win as (
    select case
      when p_sort in ('hot', 'new') then '-infinity'::timestamptz
      when p_timeframe = 'today' then now() - interval '1 day'
      when p_timeframe = 'week'  then now() - interval '7 days'
      when p_timeframe = 'month' then now() - interval '30 days'
      when p_timeframe = 'year'  then now() - interval '365 days'
      else '-infinity'::timestamptz
    end as since
  )
  select
    g.id, g.creator_id, g.title, g.slug, g.description, g.source_type,
    g.code, g.external_url, g.created_at,
    p.username, p.display_name, p.avatar_url,
    g.device_optimization, g.best_player_size, g.best_orientation,
    v.score, pl.play_count, pl.playtime_seconds, rc.cursed_count
  from public.games g
  join public.profiles p on p.id = g.creator_id
  cross join win
  left join lateral (
    select coalesce(sum(vt.value), 0)::bigint as score
    from public.votes vt
    where vt.game_id = g.id and vt.created_at >= win.since
  ) v on true
  left join lateral (
    select count(*)::bigint as play_count,
           coalesce(sum(pp.seconds_played), 0)::bigint as playtime_seconds
    from public.plays pp
    where pp.game_id = g.id and pp.created_at >= win.since
  ) pl on true
  left join lateral (
    select count(*)::bigint as cursed_count
    from public.reactions rr
    where rr.game_id = g.id and rr.kind = 'cursed' and rr.created_at >= win.since
  ) rc on true
  where g.status = 'published'
    and (
      p_device = 'all'
      or (p_device = 'desktop'
          and coalesce(g.device_optimization, 'desktop_and_mobile') in ('desktop','desktop_and_mobile'))
      or (p_device = 'mobile'
          and coalesce(g.device_optimization, 'desktop_and_mobile') in ('mobile','desktop_and_mobile'))
    )
  order by
    case when p_sort = 'hot'
      then log(greatest(abs(v.score), 1)::numeric)
         + sign(v.score::numeric) * (extract(epoch from g.created_at) / 45000.0)
    end desc nulls last,
    case when p_sort = 'top' then v.score end desc nulls last,
    case when p_sort = 'playtime' then pl.playtime_seconds end desc nulls last,
    case when p_sort = 'cursed' then rc.cursed_count end desc nulls last,
    g.created_at desc
  limit 100;
$$;

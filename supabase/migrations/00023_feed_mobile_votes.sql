-- GAMESLOP migration 23: surface the community mobile verdict in the feeds.
--
-- The game page already shows the "disputed" warning from the mobile poll
-- (migration 21). This adds the works/broken tally to the feed functions so the
-- "📱 Mobile friendly" badge on FEED CARDS can show the same warning — a bad
-- mobile claim is visible while scrolling, not only after clicking in.
-- Mobile counts are ALL-TIME (a game works on a phone or it doesn't — not a
-- time-windowed popularity metric). Must drop+recreate since the shape changes.

drop function if exists public.get_games_feed(text, text, text, uuid);

create function public.get_games_feed(
  p_sort text default 'hot',
  p_timeframe text default 'all',
  p_device text default 'all',
  p_creator uuid default null
)
returns table (
  id uuid, creator_id uuid, title text, slug text, description text,
  source_type text, code text, external_url text, created_at timestamptz,
  creator_username text, creator_display_name text, creator_avatar_url text,
  device_optimization text, best_player_size text, best_orientation text,
  score bigint, play_count bigint, playtime_seconds bigint,
  cursed_count bigint, loved_count bigint,
  mobile_works bigint, mobile_broken bigint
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
    v.score, pl.play_count, pl.playtime_seconds, rc.cursed_count, lc.loved_count,
    mv.mobile_works, mv.mobile_broken
  from public.games g
  join public.profiles p on p.id = g.creator_id
  cross join win
  left join lateral (
    select coalesce(sum(vt.value), 0)::bigint as score
    from public.votes vt where vt.game_id = g.id and vt.created_at >= win.since
  ) v on true
  left join lateral (
    select count(*)::bigint as play_count,
           coalesce(sum(pp.seconds_played), 0)::bigint as playtime_seconds
    from public.plays pp where pp.game_id = g.id and pp.created_at >= win.since
  ) pl on true
  left join lateral (
    select count(*)::bigint as cursed_count
    from public.reactions rr
    where rr.game_id = g.id and rr.kind = 'cursed' and rr.created_at >= win.since
  ) rc on true
  left join lateral (
    select count(*)::bigint as loved_count
    from public.reactions rl
    where rl.game_id = g.id and rl.kind = 'loved' and rl.created_at >= win.since
  ) lc on true
  left join lateral (
    select count(*) filter (where m.works)::bigint as mobile_works,
           count(*) filter (where not m.works)::bigint as mobile_broken
    from public.mobile_votes m where m.game_id = g.id
  ) mv on true
  where g.status = 'published'
    and (p_creator is null or g.creator_id = p_creator)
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
    case when p_sort = 'loved' then lc.loved_count end desc nulls last,
    g.created_at desc
  limit 100;
$$;

drop function if exists public.get_loved_games(uuid);

create function public.get_loved_games(p_user uuid)
returns table (
  id uuid, creator_id uuid, title text, slug text, description text,
  source_type text, code text, external_url text, created_at timestamptz,
  creator_username text, creator_display_name text, creator_avatar_url text,
  device_optimization text, best_player_size text, best_orientation text,
  score bigint, play_count bigint, playtime_seconds bigint,
  cursed_count bigint, loved_count bigint,
  mobile_works bigint, mobile_broken bigint
)
language sql
stable
set search_path = ''
as $$
  select
    g.id, g.creator_id, g.title, g.slug, g.description, g.source_type,
    g.code, g.external_url, g.created_at,
    p.username, p.display_name, p.avatar_url,
    g.device_optimization, g.best_player_size, g.best_orientation,
    v.score, pl.play_count, pl.playtime_seconds, rc.cursed_count, lc.loved_count,
    mv.mobile_works, mv.mobile_broken
  from public.reactions love
  join public.games g on g.id = love.game_id
  join public.profiles p on p.id = g.creator_id
  left join lateral (
    select coalesce(sum(vt.value), 0)::bigint as score
    from public.votes vt where vt.game_id = g.id
  ) v on true
  left join lateral (
    select count(*)::bigint as play_count,
           coalesce(sum(pp.seconds_played), 0)::bigint as playtime_seconds
    from public.plays pp where pp.game_id = g.id
  ) pl on true
  left join lateral (
    select count(*)::bigint as cursed_count
    from public.reactions rr where rr.game_id = g.id and rr.kind = 'cursed'
  ) rc on true
  left join lateral (
    select count(*)::bigint as loved_count
    from public.reactions rl where rl.game_id = g.id and rl.kind = 'loved'
  ) lc on true
  left join lateral (
    select count(*) filter (where m.works)::bigint as mobile_works,
           count(*) filter (where not m.works)::bigint as mobile_broken
    from public.mobile_votes m where m.game_id = g.id
  ) mv on true
  where love.user_id = p_user
    and love.kind = 'loved'
    and g.status = 'published'
  order by love.created_at desc
  limit 100;
$$;

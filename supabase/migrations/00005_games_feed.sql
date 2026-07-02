-- GAMESLOP migration 5: the game feed (Prompt 3)
-- One RPC computes windowed stats and ordering for all sort/time combinations.
--
-- Sorts: hot (default), new, top, playtime, cursed
-- Time : today, week, month, year, all  (ignored by hot & new — both recency-based)
--
-- "within the timeframe" = votes/plays/cursed-reacts whose own created_at falls
-- in the window. Hot & New always use the all-time window.

create or replace function public.get_games_feed(
  p_sort text default 'hot',
  p_timeframe text default 'all'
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
  order by
    -- Hot: log-scaled net votes + recency (Reddit-style time decay)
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

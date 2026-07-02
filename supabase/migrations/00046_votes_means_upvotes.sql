-- GAMESLOP migration 46: "votes" means UPVOTES (reconcile board + profile)
--
-- "votes" meant three different things: Most Beloved = sum of per-game floored NET
-- (max(0, up-down)); the profile creator "Votes" stat = count of ALL ballots (so
-- downvotes inflated it as if they were love); the game card = pure net. This
-- unifies the CREATOR-reputation sense of "votes" to TOTAL UPVOTES RECEIVED
-- (count of value=1) in BOTH places, so the board number and the profile number
-- agree and "beloved = loved". Net stays the per-game card score + feed sort, so
-- downvotes still bury bad games -- they just no longer define a creator's standing.
--
-- get_creator_board feeds Most Beloved AND (post mig 43/45) the achievement rank +
-- badges, so this one change propagates coherently. Reputation achievements
-- (c_best_score = per-game NET milestone) are a separate axis and unchanged.
-- Grant-only re-sync at the end (the Most Beloved rank can shift, so c_best_rank
-- may change -> may grant Leaderboard achievements, never revoke).
--
-- Bodies are the CURRENT ones (get_creator_board mig 45, get_profile_stats mig 39)
-- patched with ONLY the upvote change (constructed + reverse-diff-verified).

-- 1. Most Beloved: best_score = total UPVOTES received.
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
      coalesce((select count(*) from public.votes v
        where v.game_id = g.id and v.value = 1 and v.created_at >= w.since), 0) as score,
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
      -- Most Beloved: total UPVOTES received (count of +1 votes only); downvotes are
      -- ignored entirely -- beloved = loved. (The per-game GREATEST is a no-op now, since upvote counts are >= 0.)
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

-- 2. Profile creator "Votes" stat: total UPVOTES received (was count of all ballots).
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
      where g.creator_id = profile_id and g.status = 'published' and v.value = 1
    ),
    'cursed_reacts', (
      select count(*) from public.reactions r
      join public.games g on g.id = r.game_id
      where g.creator_id = profile_id and g.status = 'published' and r.kind = 'cursed'
    ),
    'total_comments', (
      select count(*) from public.comments c
      join public.games g on g.id = c.game_id
      where g.creator_id = profile_id and g.status = 'published'
    ),
    'player_playtime_seconds', (
      select coalesce(sum(p.seconds_played), 0) from public.plays p
      where p.player_id = profile_id
    ),
    'player_plays', (
      select count(*) from public.plays p
      where p.player_id = profile_id
    ),
    'achievements_earned', (
      select count(*) from public.user_achievements ua
      where ua.user_id = profile_id
    ),
    'favorites_count', (
      select least(count(*), 100) from public.reactions love
      join public.games g on g.id = love.game_id
      where love.user_id = profile_id and love.kind = 'loved' and g.status = 'published'
    )
  );
$$;

-- 3. Re-sync so any shifted Most Beloved rank is reflected now (grant-only).
do $do$
declare
  u record;
begin
  for u in select id from public.profiles loop
    perform public.sync_achievements(u.id);
  end loop;
end
$do$;

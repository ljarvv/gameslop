-- GAMESLOP migration 27: static thumbnails (cover images).
--
-- Thumbnails used to be LIVE frozen game iframes — which showed whatever loaded
-- first (often a title/instructions screen), lagged on browser zoom, and ran a
-- whole wall of mini-games at once. This makes every thumbnail a STATIC IMAGE
-- stored in the (previously unused) games.cover_url column, fed by three sources,
-- in priority order: a creator UPLOAD (cropped), a creator CAPTURE of a gameplay
-- frame, or an AUTO snapshot of the opening frame taken at preview/serve time.
-- Renders as a plain <img> (zero-lag resize, no scrollbars, far lighter).
--
-- cover_url already exists (migration 00002); no column add. This adds:
--   1. a public 'covers' storage bucket + RLS (owners write under their own folder),
--   2. set_game_cover() — owner-only setter,
--   3. cover_url surfaced in the feed RPCs,
--   4. cover_url carried when a working-copy revision is published onto its parent.

-- ============================================================
-- 1. Storage bucket for cover images
-- ============================================================
insert into storage.buckets (id, name, public)
values ('covers', 'covers', true)
on conflict (id) do nothing;

-- Public read (the bucket is public; this makes the API SELECT explicit).
drop policy if exists "covers public read" on storage.objects;
create policy "covers public read" on storage.objects
  for select using (bucket_id = 'covers');

-- A creator may write ONLY under their own uid folder: covers/<uid>/<gameId>.webp.
-- foldername(name)[1] is the first path segment, which we pin to auth.uid().
drop policy if exists "covers owner insert" on storage.objects;
create policy "covers owner insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "covers owner update" on storage.objects;
create policy "covers owner update" on storage.objects
  for update to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

-- ============================================================
-- 2. Owner-only cover setter (mirrors set_game_natural_size, but owner-gated —
--    a cover is curated, not a public backfill). p_url null clears it (→ auto).
-- ============================================================
create or replace function public.set_game_cover(p_game uuid, p_url text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.games g
  set cover_url = p_url
  where g.id = p_game
    and g.creator_id = auth.uid()
    and (p_url is null or (p_url like 'https://%' and length(p_url) <= 1000));
$$;

grant execute on function public.set_game_cover(uuid, text) to authenticated;

-- ============================================================
-- 3. Surface cover_url in the feed RPCs (added right after external_url).
--    Must drop+recreate since the row shape changes.
-- ============================================================
drop function if exists public.get_games_feed(text, text, text, uuid);

create function public.get_games_feed(
  p_sort text default 'hot',
  p_timeframe text default 'all',
  p_device text default 'all',
  p_creator uuid default null
)
returns table (
  id uuid, creator_id uuid, title text, slug text, description text,
  source_type text, code text, external_url text, cover_url text, created_at timestamptz,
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
    g.code, g.external_url, g.cover_url, g.created_at,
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
  source_type text, code text, external_url text, cover_url text, created_at timestamptz,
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
    g.code, g.external_url, g.cover_url, g.created_at,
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

-- ============================================================
-- 4. Carry cover_url when a working copy is published onto its parent (else an
--    edit would silently drop the creator's chosen thumbnail).
-- ============================================================
create or replace function public.publish_revision(p_revision uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  rev public.games;
  parent_slug text;
begin
  select * into rev from public.games where id = p_revision;
  if rev.id is null then
    raise exception 'revision not found';
  end if;
  if rev.revises is null then
    raise exception 'not a revision';
  end if;
  if rev.creator_id <> auth.uid() then
    raise exception 'not your revision';
  end if;

  update public.games p set
    title               = rev.title,
    description         = rev.description,
    source_type         = rev.source_type,
    code                = rev.code,
    external_url        = rev.external_url,
    cover_url           = rev.cover_url,
    device_optimization = rev.device_optimization,
    best_orientation    = rev.best_orientation,
    best_player_size    = rev.best_player_size,
    frame_w             = rev.frame_w,
    frame_h             = rev.frame_h,
    natural_width       = rev.natural_width,
    natural_height      = rev.natural_height
  where p.id = rev.revises and p.creator_id = auth.uid()
  returning p.slug into parent_slug;

  if parent_slug is null then
    raise exception 'parent game not found or not yours';
  end if;

  delete from public.games where id = p_revision;
  return parent_slug;
end;
$$;

grant execute on function public.publish_revision(uuid) to authenticated;

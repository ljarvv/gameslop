-- GAMESLOP migration 50: genre tags.
--
-- A CONTROLLED genre vocabulary (creators pick 1-3 from a fixed list, primary
-- first) derived from the top browser-game portals' taxonomies and vetted for
-- search demand + vibecoded fit. Free-form tags were rejected on purpose: curation
-- is the moat, and free tags spawn thin doorway pages that rank poorly.
--
-- Two parts:
--   (A) genres          - the vocabulary + per-genre landing copy (admin-managed).
--   (B) games.genres[]  - per-game assignment as an ARRAY COLUMN, so it rides the
--                         revision-clone machinery (migration 31 builds publish_revision's
--                         column list dynamically minus a deny-list) with NO changes to
--                         publish_revision: genres carry through edits automatically,
--                         exactly like every other content/framing column.
-- Then the feed RPCs gain a genre filter + return the array for card chips. The feed
-- functions are recreated from their CURRENT (migration 27) shape WITH cover_url.
-- Idempotent.

-- ============================================================
-- (A) Genre vocabulary
-- ============================================================
create table if not exists public.genres (
  slug       text primary key,
  name       text not null,
  blurb      text,
  sort       int  not null default 100,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.genres enable row level security;

drop policy if exists "Genres are viewable by everyone" on public.genres;
create policy "Genres are viewable by everyone"
  on public.genres for select using (true);

drop policy if exists "Admins manage genres" on public.genres;
create policy "Admins manage genres"
  on public.genres for all
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

-- Seed the vetted vocabulary. Twin of src/lib/genres.ts (keep in sync). Dollar-quoted
-- blurbs so apostrophes/dashes need no escaping. Idempotent (re-running updates copy).
insert into public.genres (slug, name, blurb, sort) values
  ('puzzle', 'Puzzle', $g$Logic, match, and word puzzles cooked up by code — Sudoku, 2048, Wordle clones and stranger brain-benders, all free to play right in your browser, no download, no login.$g$, 10),
  ('arcade', 'Arcade', $g$Snake, Pong, Breakout and Pac-Man's weird cousins — the bite-sized, high-score arcade classics that vibecoders crank out by the dozen, free and no download.$g$, 20),
  ('shooter', 'Shooter', $g$Point, click, and unload — vibecoded browser shooters from twin-stick space blasters to bullet-hell dodge-fests, all free, all in your tab, no install required.$g$, 30),
  ('action', 'Action', $g$Twitchy, reflex-frying vibecoded action games — dodge, blast, and brawl your way through browser-made chaos, all free and no download.$g$, 40),
  ('platformer', 'Platformer', $g$Jump, dash, and bop your way through vibecoded browser platformers — free, no download, no login, just you versus the gaps.$g$, 50),
  ('clicker-idle', 'Clicker / Idle', $g$Number-go-up, baby — clicker and idle games you can leave running in a tab while a vibecoded economy quietly grows out of control, no download, no login, just play.$g$, 60),
  ('card-board', 'Card & Board', $g$Solitaire, blackjack, chess, checkers, mahjong and scrappy little deckbuilders — the tabletop classics, vibecoded and served free in your browser, no login, no download.$g$, 70),
  ('strategy', 'Strategy', $g$Outwit the machine: vibecoded strategy browser games — turn-based tactics, grid skirmishes, build-and-defend and RTS-lite, all free, no download, no login.$g$, 80),
  ('tower-defense', 'Tower Defense', $g$Plant your towers, hold the line, and watch wave after wave of doomed little baddies trickle into the grinder — free vibecoded tower defense games you can play right in the browser, no download, no login.$g$, 90),
  ('adventure', 'Adventure', $g$Point-and-click escapes, room-by-room exploration, and click-a-thing-figure-it-out stories — free vibecoded adventure games you play in the browser, no login, no download.$g$, 100),
  ('rpg', 'RPG', $g$Vibecoded RPGs and dungeon crawlers — level up, loot the dungeon, and chase one more floor in browser games you can play free, no login, no download.$g$, 110),
  ('roguelike', 'Roguelike', $g$Procedurally-generated dungeon crawls, deckbuilders, and survivor runs where death is permanent and every retry is a fresh seed — free, no download, just one more run.$g$, 120),
  ('survival', 'Survival', $g$Outlast the swarm: survivors-like auto-shooters and scrappy stay-alive games where you dodge, level up, and see how long you last — all vibecoded, all free, no download.$g$, 130),
  ('simulation', 'Simulation', $g$Run the joint, work the grill, or build an empire one click at a time — vibecoded tycoon, management, and life sims you can play free in your browser, no download, no login.$g$, 140),
  ('racing', 'Racing / Driving', $g$Floor it through vibecoded browser racers — drift karts, endless highway dodgers, top-down lane burners and jank little driving sims, all free and zero download.$g$, 150),
  ('sports', 'Sports', $g$Vibecoded sports games you can play free in your browser — janky basketball tosses, penalty shootouts, golf physics, and pool that obeys its own laws, no download, no login, no shin pads.$g$, 160),
  ('physics', 'Physics', $g$Gravity, ragdolls, and teetering towers — vibecoded physics games and sandbox toys where one wrong nudge sends the whole thing crashing, free, no download, play in your browser.$g$, 170),
  ('word', 'Word', $g$Vibecoded word games to play free in your browser, no login — guess-the-word, anagrams, hangman, and Wordle-flavored slop where the only weapon is your vocabulary.$g$, 180),
  ('trivia', 'Trivia / Quiz', $g$Bite-sized vibecoded trivia and quiz games — answer-or-bust questions on everything from pop culture to total nonsense, free in your browser, no login, no download.$g$, 190),
  ('educational', 'Educational', $g$Vibecoded browser games that secretly teach you something — typing drills, math blasters, spelling spinners and geography quizzes, all free, no login, no download, learning optional.$g$, 200),
  ('rhythm', 'Rhythm / Music', $g$Tap, strum, and hammer to the beat — vibecoded rhythm and music games you play free in your browser, no download, no quarters, just you and the groove.$g$, 210),
  ('funny', 'Funny', $g$Dumb little browser games made to make you laugh — joke toys, meme machines, ragdoll nonsense, and gloriously cursed experiments, all free and instant, no download.$g$, 220)
on conflict (slug) do update
  set name = excluded.name, blurb = excluded.blurb, sort = excluded.sort;

-- ============================================================
-- (B) Per-game assignment (array column → rides the revision machinery for free)
-- ============================================================
alter table public.games
  add column if not exists genres text[] not null default '{}';

alter table public.games drop constraint if exists games_genres_max3;
alter table public.games add constraint games_genres_max3
  check (array_length(genres, 1) is null or array_length(genres, 1) <= 3);

create index if not exists games_genres_gin on public.games using gin (genres);

-- Integrity: every assigned slug must exist in the vocabulary. Defense-in-depth to
-- the curated picker (a creator's own rows are writable via the anon key, so a buggy
-- or malicious client could otherwise inject junk slugs that pollute genre filters).
-- is_active is intentionally NOT enforced here, so deactivating a genre never blocks
-- editing games that already carry it.
create or replace function public.validate_game_genres()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.genres is not null and array_length(new.genres, 1) > 0
     and exists (
       select 1 from unnest(new.genres) as gg
       where gg not in (select slug from public.genres)
     )
  then
    raise exception 'unknown genre slug in %', new.genres;
  end if;
  return new;
end;
$$;

drop trigger if exists games_validate_genres on public.games;
create trigger games_validate_genres
  before insert or update of genres on public.games
  for each row execute function public.validate_game_genres();

-- ============================================================
-- (C) Feed RPCs: add a genre filter + return the array. Drop+recreate (shape
--     change). Recreated from migration 27's current definitions (WITH cover_url);
--     the only additions are p_genre, the genres column, and the genre WHERE clause.
-- ============================================================
drop function if exists public.get_games_feed(text, text, text, uuid);
drop function if exists public.get_games_feed(text, text, text, uuid, text);

create function public.get_games_feed(
  p_sort text default 'hot',
  p_timeframe text default 'all',
  p_device text default 'all',
  p_creator uuid default null,
  p_genre text default null
)
returns table (
  id uuid, creator_id uuid, title text, slug text, description text,
  source_type text, code text, external_url text, cover_url text, created_at timestamptz,
  creator_username text, creator_display_name text, creator_avatar_url text,
  device_optimization text, best_player_size text, best_orientation text, genres text[],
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
    g.device_optimization, g.best_player_size, g.best_orientation, g.genres,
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
    and (p_genre is null or g.genres @> array[p_genre]::text[])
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
  device_optimization text, best_player_size text, best_orientation text, genres text[],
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
    g.device_optimization, g.best_player_size, g.best_orientation, g.genres,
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

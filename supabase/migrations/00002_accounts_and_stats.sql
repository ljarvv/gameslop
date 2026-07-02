-- GAMESLOP migration 2: accounts & profiles (Prompt 1)
-- Adds is_admin, locks down editable profile columns, creates the minimal
-- tables stats are computed from, and a get_profile_stats() function.
-- Rule: stats are ALWAYS computed from rows, never stored as editable numbers.

-- ============================================================
-- 1. Admin flag (moderation/curation later)
-- ============================================================
alter table public.profiles
  add column is_admin boolean not null default false;

-- Users may only update their identity columns — NOT is_admin.
revoke update on table public.profiles from anon, authenticated;
grant update (username, display_name, avatar_url, bio)
  on table public.profiles to authenticated;

-- Keep updated_at honest
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================
-- 2. Games (minimal — the submission flow arrives in a later prompt)
-- ============================================================
create table public.games (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  slug text unique not null check (slug ~ '^[a-z0-9-]{3,60}$'),
  description text check (char_length(description) <= 500),
  cover_url text,
  created_at timestamptz not null default now()
);

alter table public.games enable row level security;

create policy "Games are viewable by everyone"
  on public.games for select using (true);

create policy "Users can serve their own slop"
  on public.games for insert
  with check ((select auth.uid()) = creator_id);

create policy "Users can update their own games"
  on public.games for update
  using ((select auth.uid()) = creator_id)
  with check ((select auth.uid()) = creator_id);

create policy "Users can delete their own games"
  on public.games for delete
  using ((select auth.uid()) = creator_id);

create index games_creator_idx on public.games (creator_id);

-- ============================================================
-- 3. Plays — one row per play session; guests welcome (player_id null)
-- ============================================================
create table public.plays (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  player_id uuid references public.profiles (id) on delete set null,
  seconds_played integer not null default 0
    check (seconds_played >= 0 and seconds_played <= 86400),
  created_at timestamptz not null default now()
);

alter table public.plays enable row level security;

create policy "Plays are viewable by everyone"
  on public.plays for select using (true);

create policy "Anyone can record a play (guests as null)"
  on public.plays for insert
  with check (player_id is null or player_id = (select auth.uid()));

create index plays_game_idx on public.plays (game_id);

-- ============================================================
-- 4. Votes — one per user per game
-- ============================================================
create table public.votes (
  game_id uuid not null references public.games (id) on delete cascade,
  voter_id uuid not null references public.profiles (id) on delete cascade,
  value smallint not null default 1 check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (game_id, voter_id)
);

alter table public.votes enable row level security;

create policy "Votes are viewable by everyone"
  on public.votes for select using (true);

create policy "Users manage their own votes (insert)"
  on public.votes for insert
  with check ((select auth.uid()) = voter_id);

create policy "Users manage their own votes (update)"
  on public.votes for update
  using ((select auth.uid()) = voter_id)
  with check ((select auth.uid()) = voter_id);

create policy "Users manage their own votes (delete)"
  on public.votes for delete
  using ((select auth.uid()) = voter_id);

-- ============================================================
-- 5. Reactions — e.g. "cursed"; one per user per game per kind
-- ============================================================
create table public.reactions (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('cursed')),
  created_at timestamptz not null default now(),
  primary key (game_id, user_id, kind)
);

alter table public.reactions enable row level security;

create policy "Reactions are viewable by everyone"
  on public.reactions for select using (true);

create policy "Users manage their own reactions (insert)"
  on public.reactions for insert
  with check ((select auth.uid()) = user_id);

create policy "Users manage their own reactions (delete)"
  on public.reactions for delete
  using ((select auth.uid()) = user_id);

-- ============================================================
-- 6. Achievements (defined by the platform, earned by users)
-- ============================================================
create table public.achievements (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  description text
);

alter table public.achievements enable row level security;

create policy "Achievements are viewable by everyone"
  on public.achievements for select using (true);
-- no insert/update policies: only service role / dashboard defines them

create table public.user_achievements (
  user_id uuid not null references public.profiles (id) on delete cascade,
  achievement_id uuid not null references public.achievements (id) on delete cascade,
  earned_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

alter table public.user_achievements enable row level security;

create policy "Earned achievements are viewable by everyone"
  on public.user_achievements for select using (true);
-- no insert policy: awarding happens server-side later

-- ============================================================
-- 7. Profile stats — computed live, never stored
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
      where g.creator_id = profile_id
    ),
    'total_plays', (
      select count(*) from public.plays p
      join public.games g on g.id = p.game_id
      where g.creator_id = profile_id
    ),
    'total_playtime_seconds', (
      select coalesce(sum(p.seconds_played), 0) from public.plays p
      join public.games g on g.id = p.game_id
      where g.creator_id = profile_id
    ),
    'total_votes', (
      select count(*) from public.votes v
      join public.games g on g.id = v.game_id
      where g.creator_id = profile_id
    ),
    'cursed_reacts', (
      select count(*) from public.reactions r
      join public.games g on g.id = r.game_id
      where g.creator_id = profile_id and r.kind = 'cursed'
    ),
    'achievements_earned', (
      select count(*) from public.user_achievements ua
      where ua.user_id = profile_id
    )
  );
$$;

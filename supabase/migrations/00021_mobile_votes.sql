-- GAMESLOP migration 21: the community "does it work on mobile?" poll.
--
-- Players test a game on their phone and vote works / doesn't-work. This is the
-- MAIN signal for whether a game's self-declared "📱 Mobile friendly" badge is
-- actually true; the creator's flag is just the initial claim, and the admin
-- override (migration 22) is the enforcement backstop. The tally is public
-- (anyone can read the counts); one vote per user per game, changeable.
-- Idempotent.

create table if not exists public.mobile_votes (
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  works boolean not null,
  created_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

create index if not exists mobile_votes_game_idx on public.mobile_votes(game_id);

alter table public.mobile_votes enable row level security;

-- Tally is public so guests see the consensus bar (guest-first: viewing never
-- needs an account).
drop policy if exists "Mobile votes are readable by everyone" on public.mobile_votes;
create policy "Mobile votes are readable by everyone"
  on public.mobile_votes for select
  using (true);

-- A logged-in user may cast / change / retract only their own vote.
drop policy if exists "Users manage their own mobile vote" on public.mobile_votes;
create policy "Users manage their own mobile vote"
  on public.mobile_votes for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

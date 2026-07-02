-- GAMESLOP migration 3: game submission, play, comments, moderation (Prompt 2)

-- ============================================================
-- 1. Admin helper (security definer so it never trips profile RLS recursion)
-- ============================================================
create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = uid), false);
$$;

-- ============================================================
-- 2. Extend games: code/url source, the prompt ("recipe"), status
-- ============================================================
alter table public.games
  add column source_type text not null default 'code'
    check (source_type in ('code', 'url')),
  add column code text,
  add column external_url text
    check (external_url is null or external_url ~* '^https?://'),
  add column prompt text check (prompt is null or char_length(prompt) <= 8000),
  add column status text not null default 'published'
    check (status in ('published', 'unpublished', 'removed')),
  add column updated_at timestamptz not null default now();

-- A game must carry the thing it claims to: code blob OR an external url.
alter table public.games add constraint game_source_present check (
  (source_type = 'code' and code is not null and char_length(code) > 0)
  or (source_type = 'url' and external_url is not null)
);

create trigger games_set_updated_at
  before update on public.games
  for each row execute function public.set_updated_at();

create index games_status_idx on public.games (status, created_at desc);

-- ------------------------------------------------------------
-- Tighten visibility: published games are public; owners and admins
-- can still see their own unpublished/removed ones.
-- ------------------------------------------------------------
drop policy "Games are viewable by everyone" on public.games;

create policy "Published games are viewable by everyone"
  on public.games for select
  using (
    status = 'published'
    or creator_id = (select auth.uid())
    or public.is_admin((select auth.uid()))
  );

-- ============================================================
-- 3. Comments (login required to write; world-readable)
-- ============================================================
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

alter table public.comments enable row level security;

create policy "Comments are viewable by everyone"
  on public.comments for select using (true);

create policy "Logged-in users can comment"
  on public.comments for insert
  with check ((select auth.uid()) = author_id);

create policy "Authors or admins can delete a comment"
  on public.comments for delete
  using ((select auth.uid()) = author_id or public.is_admin((select auth.uid())));

create index comments_game_idx on public.comments (game_id, created_at);

-- ============================================================
-- 4. Reports (login required; only admins can read them)
-- ============================================================
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  unique (game_id, reporter_id)
);

alter table public.reports enable row level security;

create policy "Logged-in users can report"
  on public.reports for insert
  with check ((select auth.uid()) = reporter_id);

create policy "Only admins can read reports"
  on public.reports for select
  using (public.is_admin((select auth.uid())));

-- ============================================================
-- 5. Moderation RPC — admins flip status; the flag is never a broad grant.
-- ============================================================
create or replace function public.admin_set_game_status(p_game_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'not authorized';
  end if;
  if p_status not in ('published', 'unpublished', 'removed') then
    raise exception 'invalid status %', p_status;
  end if;
  update public.games set status = p_status where id = p_game_id;
end;
$$;

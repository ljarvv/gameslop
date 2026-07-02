-- GameSlop Studio — saved projects.
--
-- A logged-in creator's persistent, cross-device Studio workspaces (the game code +
-- the chat transcript). Anonymous work lives only in the browser's localStorage; on
-- login it "promotes" into a row here so it survives a cache clear and follows the
-- creator to any device. A project links to the draft it was Served as (game_id).
--
-- Idempotent + grant-only (owner-scoped RLS), safe to re-run.

create extension if not exists pgcrypto;

create table if not exists public.studio_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'Untitled slop',
  code text not null default '',
  orientation_target text not null default 'either',
  model text,
  -- The chat transcript ([{role,text,bad?}, …]) — small; kept inline so a whole
  -- project (game + conversation) loads/saves in one row.
  messages jsonb not null default '[]'::jsonb,
  -- Set once the project is Served: the draft/game it produced. Null while unsaved.
  game_id uuid references public.games (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.studio_projects enable row level security;

-- Owner-only: a creator can only ever see/write their own projects.
drop policy if exists "studio_projects owner" on public.studio_projects;
create policy "studio_projects owner" on public.studio_projects
  for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- The Studio "your projects" list: newest-touched first, scoped to the owner.
create index if not exists studio_projects_owner_updated_idx
  on public.studio_projects (owner_id, updated_at desc);

-- Stamp updated_at server-side (consistent with profiles/games), so a skewed client
-- clock can't reorder the list. Conditional on the shared helper existing.
do $$
begin
  if exists (select 1 from pg_proc where proname = 'set_updated_at') then
    drop trigger if exists studio_projects_set_updated_at on public.studio_projects;
    create trigger studio_projects_set_updated_at
      before update on public.studio_projects
      for each row execute function public.set_updated_at();
  end if;
end
$$;

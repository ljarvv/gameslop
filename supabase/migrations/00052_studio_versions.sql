-- 00052_studio_versions.sql
-- STUDIO VERSIONS — the durable, cross-device version history of a kitchen project.
-- Every successful Studio build/patch/import inserts a row (the client prunes beyond the
-- newest ~12 per project, so storage stays bounded: generated games are typically 20–100 KB).
-- Each patch message carries its row id (vid); the workspace's VERSION RAIL restores from it
-- on any device — the localStorage snapshot stack (history.ts) remains the same-device fallback.
--
-- Idempotent; owner-only RLS. Apply via the Supabase dashboard SQL editor.

create table if not exists public.studio_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- Version number within the project (1, 2, 3…) — assigned client-side as max(n)+1.
  n int not null,
  code text not null,
  -- The instruction that made this version (or an import note), for the list row.
  prompt text,
  kind text not null default 'edit' check (kind in ('create', 'edit', 'restore', 'import')),
  -- The AI-authored changelog card ({title, bullets}) when the model emitted one.
  summary jsonb,
  model text,
  created_at timestamptz not null default now()
);

alter table public.studio_versions enable row level security;

drop policy if exists "studio_versions_owner" on public.studio_versions;
create policy "studio_versions_owner" on public.studio_versions
  for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- The one query shape: a project's versions, newest first — UNIQUE so two writers can
-- never mint the same version number (the client retries once on 23505).
create unique index if not exists studio_versions_project_n_key
  on public.studio_versions (project_id, n);

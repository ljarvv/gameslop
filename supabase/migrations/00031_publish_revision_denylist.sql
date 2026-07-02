-- 00031_publish_revision_denylist.sql
-- Make publish_revision FORWARD-SAFE so adding a content/framing column can never
-- silently drop on publish again.
--
-- BACKGROUND: every prior migration that added a games column (00020, 00026, 00027,
-- 00028, 00029) also had to hand-add that column to publish_revision's field-by-field
-- UPDATE. Miss one and promoting a working copy onto its live parent silently
-- discards that column's edits — a quiet data-loss landmine that has been re-armed
-- on every framing migration. This rewrite copies EVERY games column from the
-- revision onto the parent EXCEPT a small fixed deny-list of identity/lifecycle
-- columns, so any future column carries automatically and this function never needs
-- editing again. The deny-list is the only thing to maintain — and only if we add a
-- new *identity/lifecycle* column (rare), never for content/framing columns.
--
-- HOW: the SET clause is built dynamically from the catalog (information_schema),
-- minus the deny-list, then run as ONE parameterized UPDATE. Only trusted column
-- names from the catalog are interpolated (quoted with %I); the revision id is a
-- bound parameter ($1) — no SQL-injection surface. Generated/identity columns are
-- filtered out so they can never be assigned. SECURITY DEFINER + the ownership
-- checks (the revision is the caller's; the parent is the caller's) are unchanged.
--
-- BEHAVIOR-PRESERVING: the columns copied today are exactly 00029's explicit list
-- (the 15 content/framing columns); only the mechanism changes. Pure function
-- replacement — no schema change. Apply any time after the games table exists
-- (after 00029/00030); the column set is read at CALL time, so columns added by
-- later migrations are handled with no further edits here.

create or replace function public.publish_revision(p_revision uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  rev public.games;
  parent_slug text;
  set_clause text;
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

  -- "col = r.col, ..." for every games column EXCEPT the identity/lifecycle deny-list.
  -- DENY-LIST (never copied from a revision onto its parent):
  --   id, creator_id, slug       — identity, fixed for the life of the parent row
  --   status, revises            — lifecycle/role: the parent stays published; the
  --                                revision is the row that carries `revises`
  --   created_at, updated_at,
  --   previewed_at, published_at — timestamps owned by the parent / its triggers
  -- Everything else (title, description, code, cover, all framing columns, and any
  -- column added in the future) is copied automatically.
  select string_agg(format('%I = r.%I', column_name, column_name), ', ')
    into set_clause
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'games'
    and is_generated = 'NEVER'   -- never try to assign a generated column
    and is_identity = 'NO'       -- ...or a GENERATED-AS-IDENTITY column
    and column_name not in (
      'id', 'creator_id', 'slug', 'status', 'revises',
      'created_at', 'updated_at', 'previewed_at', 'published_at'
    );

  execute format(
    'update public.games p set %s from public.games r '
    'where r.id = $1 and p.id = r.revises and p.creator_id = auth.uid() '
    'returning p.slug',
    set_clause
  ) using p_revision into parent_slug;

  if parent_slug is null then
    raise exception 'parent game not found or not yours';
  end if;

  delete from public.games where id = p_revision;
  return parent_slug;
end;
$$;

grant execute on function public.publish_revision(uuid) to authenticated;

-- GAMESLOP migration 4: replace the "recipe"/prompt field with a required Description.
--
-- The games table currently has BOTH an unused legacy `description` column
-- (from migration 2, never written to by the app) and the `prompt` column.
-- We drop the empty legacy column, rename `prompt` -> `description` to keep any
-- data, then make it required.

-- 1. Drop the unused legacy description column (always null; app never wrote it).
alter table public.games drop column if exists description;

-- 2. Rename prompt -> description, preserving existing values.
alter table public.games rename column prompt to description;

-- 3. Remove the old prompt-era check (allowed null / up to 8000 chars).
alter table public.games drop constraint if exists games_prompt_check;

-- 4. Backfill any rows missing text so NOT NULL + length check can apply.
update public.games
  set description = 'No description.'
  where description is null or char_length(description) = 0;

-- 5. Enforce: every game has a short, non-empty description.
alter table public.games
  add constraint games_description_check
    check (char_length(description) between 1 and 500);

alter table public.games alter column description set not null;

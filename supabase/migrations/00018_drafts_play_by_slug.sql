-- GAMESLOP migration 18: a draft is testable at its real /g/<slug> link.
--
-- We dropped the separate per-draft "test token". A creator now tests a draft by
-- its actual game link — the same URL it will have once published (continuity).
-- So drafts join published + unlisted as "playable by anyone with the exact slug",
-- still via this security-definer function so games can't be enumerated. Only
-- 'removed' (moderator takedown) stays link-blocked for non-owners. Idempotent.

create or replace function public.get_game_by_slug(p_slug text)
returns setof public.games
language sql
stable
security definer
set search_path = ''
as $$
  select g.*
  from public.games g
  where g.slug = p_slug
    and (
      g.status <> 'removed'          -- published, unlisted, AND drafts: play by link
      or g.creator_id = auth.uid()   -- owner also sees their removed
      or public.is_admin(auth.uid())
    )
  limit 1;
$$;

-- Retire the token-based test link from migration 17 (now unused).
drop function if exists public.get_game_by_token(uuid);
drop index if exists public.games_play_token_idx;
alter table public.games drop column if exists play_token;

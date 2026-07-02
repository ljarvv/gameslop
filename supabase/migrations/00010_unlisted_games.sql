-- GAMESLOP migration 10: unlisted games (YouTube-style) (Prompt)
-- 'unpublished' now means UNLISTED: hidden from every public surface
-- (feeds/leaderboards/profiles/stats already filter status='published'), but
-- playable by anyone who has the direct /g/<slug> link. The creator controls it.
-- Moderator takedowns use the separate 'removed' status (blocked for everyone).
--
-- Link access goes through this security-definer function: it returns a game
-- ONLY by its exact slug, so unlisted games can be played-by-link but never
-- enumerated/dumped from the table (RLS still blocks broad reads of non-published rows).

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
      g.status in ('published', 'unpublished')  -- public + unlisted: anyone with the link
      or g.creator_id = auth.uid()              -- owner also sees their drafts / removed
      or public.is_admin(auth.uid())
    )
  limit 1;
$$;

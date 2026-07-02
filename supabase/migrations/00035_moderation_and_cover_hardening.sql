-- GAMESLOP migration 35: close two authz/abuse gaps from the pre-launch security
-- audit. (Play-count forgery is a SEPARATE, deliberately-ACCEPTED pre-launch risk
-- — guests + logged-in plays both count toward all metrics by design — and is NOT
-- touched here.)
--
--   1. Moderation can't be undone by the creator. The owner UPDATE policy on
--      public.games (00002) has no status-transition guard, so a creator whose
--      game an admin set to 'removed' could simply UPDATE it back to 'published'
--      from the client, defeating the takedown. A BEFORE UPDATE trigger now
--      blocks any NON-admin from moving a row OUT of 'removed'. Admin restores
--      still work: admin_set_game_status (00003) is SECURITY DEFINER, but
--      auth.uid() inside it is still the admin (definer changes the role, not the
--      JWT subject), so is_admin(auth.uid()) is true and the trigger allows it.
--      Normal owner transitions (draft/unpublished <-> published) are unaffected
--      because they never start from 'removed'.
--
--   2. covers storage bucket hardening: cap object size + restrict MIME types
--      (it was unlimited/any-type — usable as free public file hosting), and add
--      the missing owner DELETE policy so creators can prune their own covers.

-- ============================================================
-- 1. Guard: only a moderator can restore a 'removed' game
-- ============================================================
create or replace function public.guard_removed_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'removed'
     and new.status <> 'removed'
     and not public.is_admin(auth.uid()) then
    raise exception 'a removed game can only be restored by a moderator';
  end if;
  return new;
end;
$$;

drop trigger if exists games_guard_removed on public.games;
create trigger games_guard_removed
  before update on public.games
  for each row execute function public.guard_removed_status();

-- ============================================================
-- 2. covers bucket: size + MIME caps, and the missing owner DELETE policy
-- ============================================================
update storage.buckets
  set file_size_limit = 524288,  -- 512 KB; a ~960px webp thumbnail is far under this
      allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg']
  where id = 'covers';

drop policy if exists "covers owner delete" on storage.objects;
create policy "covers owner delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

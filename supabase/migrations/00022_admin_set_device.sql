-- GAMESLOP migration 22: admin override for the mobile-friendly flag.
--
-- The enforcement backstop to the community poll (migration 21): when players
-- report a game's "📱 Mobile friendly" claim is false (or a desktop-only game
-- actually works great on a phone), an admin can correct the stored flag.
-- Mirrors admin_set_game_status exactly — admins moderate metadata, they never
-- edit a creator's authored content (title/description/code).

create or replace function public.admin_set_device(p_game_id uuid, p_device text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'not authorized';
  end if;
  if p_device not in ('desktop', 'mobile', 'desktop_and_mobile') then
    raise exception 'invalid device %', p_device;
  end if;
  update public.games set device_optimization = p_device where id = p_game_id;
end;
$$;

grant execute on function public.admin_set_device(uuid, text) to authenticated;

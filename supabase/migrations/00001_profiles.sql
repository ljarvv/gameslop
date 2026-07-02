-- GAMESLOP: profiles
-- One row per auth user. Created automatically on signup via trigger.
-- Guest-first rule: everything here is world-readable; only the owner can write.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique not null,
  display_name text,
  avatar_url text,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint username_format check (username ~ '^[a-z0-9_]{3,24}$')
);

alter table public.profiles enable row level security;

create policy "Profiles are viewable by everyone"
  on public.profiles for select
  using (true);

create policy "Users can update their own profile"
  on public.profiles for update
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Derive a username + avatar from the OAuth provider metadata
-- (Discord: user_name/avatar_url, Google: name/picture, magic link: email).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  base_name text;
  candidate text;
  suffix int := 0;
begin
  base_name := lower(coalesce(
    new.raw_user_meta_data ->> 'user_name',
    new.raw_user_meta_data ->> 'preferred_username',
    new.raw_user_meta_data ->> 'name',
    split_part(new.email, '@', 1),
    'chef'
  ));
  -- squash to the allowed charset, pad if too short
  base_name := regexp_replace(base_name, '[^a-z0-9_]', '_', 'g');
  base_name := left(base_name, 20);
  if length(base_name) < 3 then
    base_name := base_name || '_chef';
  end if;

  candidate := base_name;
  while exists (select 1 from public.profiles where username = candidate) loop
    suffix := suffix + 1;
    candidate := base_name || suffix::text;
  end loop;

  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    candidate,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      new.raw_user_meta_data ->> 'user_name'
    ),
    coalesce(
      new.raw_user_meta_data ->> 'avatar_url',
      new.raw_user_meta_data ->> 'picture'
    )
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for any users who signed up before this migration ran.
do $$
declare
  u record;
  base_name text;
  candidate text;
  suffix int;
begin
  for u in
    select * from auth.users au
    where not exists (select 1 from public.profiles p where p.id = au.id)
  loop
    base_name := lower(coalesce(
      u.raw_user_meta_data ->> 'user_name',
      u.raw_user_meta_data ->> 'preferred_username',
      u.raw_user_meta_data ->> 'name',
      split_part(u.email, '@', 1),
      'chef'
    ));
    base_name := regexp_replace(base_name, '[^a-z0-9_]', '_', 'g');
    base_name := left(base_name, 20);
    if length(base_name) < 3 then
      base_name := base_name || '_chef';
    end if;

    candidate := base_name;
    suffix := 0;
    while exists (select 1 from public.profiles where username = candidate) loop
      suffix := suffix + 1;
      candidate := base_name || suffix::text;
    end loop;

    insert into public.profiles (id, username, display_name, avatar_url)
    values (
      u.id,
      candidate,
      coalesce(
        u.raw_user_meta_data ->> 'full_name',
        u.raw_user_meta_data ->> 'name',
        u.raw_user_meta_data ->> 'user_name'
      ),
      coalesce(
        u.raw_user_meta_data ->> 'avatar_url',
        u.raw_user_meta_data ->> 'picture'
      )
    );
  end loop;
end $$;

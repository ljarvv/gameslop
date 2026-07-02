-- GAMESLOP migration 11: achievement progress + trophy case (gamification)
--
-- Two additions, no destructive changes:
--   1. user_achievements.pinned — which earned trophies a creator displays in
--      their public "trophy case" (max 3, enforced by the RPC below).
--   2. get_achievement_progress() — surfaces the RAW metrics that
--      sync_achievements() already computes, so the UI can draw progress bars
--      (e.g. "847 / 1,000 plays") instead of a binary earned/locked chip.
--      Single source of truth: thresholds here MUST match sync_achievements().

-- ============================================================
-- 1. Pin flag for the trophy case
-- ============================================================
alter table public.user_achievements
  add column if not exists pinned boolean not null default false;

-- ============================================================
-- 2. Owner sets which of their earned trophies are pinned (max 3).
--    security definer so it can write user_achievements (which has no public
--    update policy); it only ever touches the caller's own rows.
-- ============================================================
create or replace function public.set_pinned_achievement(
  p_code text,
  p_pinned boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ach uuid;
  v_pinned_count int;
begin
  if auth.uid() is null then
    raise exception 'must be signed in';
  end if;

  select id into v_ach from public.achievements where code = p_code;
  if v_ach is null then
    raise exception 'unknown achievement %', p_code;
  end if;

  if p_pinned then
    select count(*) into v_pinned_count
    from public.user_achievements
    where user_id = auth.uid() and pinned = true;
    if v_pinned_count >= 3 then
      raise exception 'pin_limit';
    end if;
  end if;

  -- Only updates a row the caller actually earned → can't pin a locked trophy.
  update public.user_achievements
    set pinned = p_pinned
    where user_id = auth.uid() and achievement_id = v_ach;
end;
$$;

-- ============================================================
-- 3. Progress toward every achievement for one creator.
--    Returns a json array of { code, current, target }. The frontend draws
--    the bar; "earned" stays authoritative via user_achievements.
--    `current`/`target` use the SAME thresholds as sync_achievements():
--      first_serve     games            >= 1
--      line_cook       games            >= 5
--      crowd_pleaser   best game plays  >= 1000
--      time_vampire    total seconds    >= 3,600,000 (1000 hrs)
--      cursed_chef     best game skulls >= 10
--      certified_fresh best game score  >= 100
--      acquired_taste  worst game score <= -5   (downward)
--      house_special   best game's met-conditions (plays>=100, score>=10,
--                                                   cursed>=1) out of 3
--      top_of_slop     #1 on any board  (1 or 0)
-- ============================================================
create or replace function public.get_achievement_progress(p_user uuid)
returns json
language sql
stable
set search_path = ''
as $$
  with pg as (
    select
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ),
  agg as (
    select
      (select count(*) from pg) as games,
      coalesce(max(plays), 0) as max_plays,
      coalesce(sum(pt), 0) as total_pt,
      coalesce(max(cursed), 0) as max_cursed,
      coalesce(max(score), 0) as max_score,
      coalesce(min(score), 0) as min_score,
      coalesce(max(
        (case when plays >= 100 then 1 else 0 end)
        + (case when score >= 10 then 1 else 0 end)
        + (case when cursed >= 1 then 1 else 0 end)
      ), 0) as house_parts
    from pg
  ),
  lead as (select * from public.get_board_leaders())
  select json_agg(t) from (
    select 'first_serve'::text as code, (select games from agg)::numeric as current, 1::numeric as target
    union all select 'line_cook',       (select games from agg),      5
    union all select 'crowd_pleaser',   (select max_plays from agg),  1000
    union all select 'time_vampire',    (select total_pt from agg),   3600000
    union all select 'cursed_chef',     (select max_cursed from agg), 10
    union all select 'certified_fresh', (select max_score from agg),  100
    union all select 'acquired_taste',  (select min_score from agg),  -5
    union all select 'house_special',   (select house_parts from agg), 3
    union all select 'top_of_slop',
      (select case when l.top_creator = p_user
                     or l.playtime_creator = p_user
                     or l.cursed_creator = p_user
                   then 1 else 0 end
         from lead l),
      1
  ) t;
$$;

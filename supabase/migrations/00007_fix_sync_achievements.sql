-- GAMESLOP migration 7: fix sync_achievements()
-- Bug: `earned := earned || 'code'` made Postgres parse the untyped string as a
-- text[] literal ("malformed array literal"), so the function threw on every
-- call and no achievements were ever granted. Use array_append() instead.

create or replace function public.sync_achievements(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_games int;
  v_max_plays bigint;
  v_total_pt bigint;
  v_max_cursed bigint;
  v_max_score bigint;
  v_min_score bigint;
  v_house boolean;
  v_top boolean;
  leaders record;
  earned text[] := '{}';
begin
  select count(*) into v_games
  from public.games g
  where g.creator_id = p_user and g.status = 'published';

  select
    coalesce(max(pc.plays), 0),
    coalesce(sum(pc.pt), 0),
    coalesce(max(pc.cursed), 0),
    coalesce(max(pc.score), 0),
    coalesce(min(pc.score), 0),
    coalesce(bool_or(pc.plays >= 100 and pc.score >= 10 and pc.cursed >= 1), false)
  into v_max_plays, v_total_pt, v_max_cursed, v_max_score, v_min_score, v_house
  from (
    select
      g.id,
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ) pc;

  select * into leaders from public.get_board_leaders();
  v_top := (leaders.top_creator = p_user
         or leaders.playtime_creator = p_user
         or leaders.cursed_creator = p_user);

  if v_games >= 1 then earned := array_append(earned, 'first_serve'); end if;
  if v_games >= 5 then earned := array_append(earned, 'line_cook'); end if;
  if v_max_plays >= 1000 then earned := array_append(earned, 'crowd_pleaser'); end if;
  if v_total_pt >= 3600000 then earned := array_append(earned, 'time_vampire'); end if;
  if v_max_cursed >= 10 then earned := array_append(earned, 'cursed_chef'); end if;
  if v_max_score >= 100 then earned := array_append(earned, 'certified_fresh'); end if;
  if v_min_score <= -5 then earned := array_append(earned, 'acquired_taste'); end if;
  if v_house then earned := array_append(earned, 'house_special'); end if;
  if v_top then earned := array_append(earned, 'top_of_slop'); end if;

  insert into public.user_achievements (user_id, achievement_id)
  select p_user, a.id
  from public.achievements a
  where a.code = any(earned)
  on conflict do nothing;
end;
$$;

-- Clarify the House Special description to state the actual thresholds
-- (the original seed was vague: "plays, votes, and a curse").
update public.achievements
  set description = 'One game with 100+ plays, +10 votes, and a curse on it.'
  where code = 'house_special';

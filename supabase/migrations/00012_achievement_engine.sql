-- GAMESLOP migration 12: data-driven achievement engine + full catalog
--
-- Turns achievements from hardcoded SQL branches into DATA. Each row carries a
-- category, audience (creator vs player), a metric key, a threshold, and a tier
-- (its rung in that category's ladder). One engine computes every metric for a
-- user; progress + granting fall out generically. Adding a new achievement
-- later is a single INSERT — no function changes.
--
-- Supersedes migration 11's hardcoded get_achievement_progress() (dropped
-- below). Keeps migration 11's user_achievements.pinned + set_pinned_achievement.

-- ============================================================
-- 1. Catalog schema: category / audience / metric / threshold / tier
-- ============================================================
alter table public.achievements
  add column if not exists category  text not null default 'misc',
  add column if not exists audience  text not null default 'creator',
  add column if not exists metric    text,
  add column if not exists threshold numeric,
  add column if not exists tier      int  not null default 1,
  add column if not exists sort      int  not null default 0;

-- Retire "Acquired Taste" (rewarded a game sinking to -5 — bad incentive).
-- Its earned rows cascade away; cursed energy is the new home for "weird".
delete from public.achievements where code = 'acquired_taste';

-- ============================================================
-- 2. The catalog. Upsert by code so existing earned rows (which reference
--    achievement_id) survive re-seeding. Thresholds calibrated to be
--    reachable on a young platform; bump them later by editing these rows.
--
--    metric keys (computed by get_user_metrics below):
--      creator: c_games c_best_score c_total_score c_best_plays
--               c_total_playtime c_best_cursed c_best_rank
--               c_combo_house c_combo_disaster c_combo_abomination
--      player:  p_games_played p_votes_cast p_cursed_given p_comments_made
-- ============================================================
insert into public.achievements
  (code, name, description, category, audience, metric, threshold, tier, sort)
values
  -- 🍳 Serving Slop (games uploaded) --------------------------------
  ('first_serve','Fry Cook','Served your first game.','serving','creator','c_games',1,1,101),
  ('seasoned_slopper','Seasoned Slopper','Served three games.','serving','creator','c_games',3,2,102),
  ('line_cook','Line Cook','Served five games.','serving','creator','c_games',5,3,103),
  ('kitchen_menace','Kitchen Menace','Served ten games. The health inspector is concerned.','serving','creator','c_games',10,4,104),
  ('prompt_alchemist','Prompt Alchemist','Served 25 games of questionable matter.','serving','creator','c_games',25,5,105),
  ('slop_factory','Slop Factory','Served 50 games. Industrial-scale nonsense.','serving','creator','c_games',50,6,106),
  ('slop_baron','Slop Baron','Served 100 games. You own the slop mines.','serving','creator','c_games',100,7,107),

  -- 🌱 Votes / Reputation (best single game, then career total) -------
  ('certified_fresh','Certified Fresh','A game reached +10 votes.','votes','creator','c_best_score',10,1,201),
  ('crowd_favorite','Crowd Favorite','A game reached +25 votes.','votes','creator','c_best_score',25,2,202),
  ('house_favorite','House Favorite','A game reached +100 votes.','votes','creator','c_best_score',100,3,203),
  ('actually_good','Actually Good?','A game reached +250 votes.','votes','creator','c_best_score',250,4,204),
  ('hall_of_slop','Hall of Slop','A game reached +500 votes.','votes','creator','c_best_score',500,5,205),
  ('public_menace','Public Menace','Your games earned +1,000 votes all together.','votes','creator','c_total_score',1000,6,206),

  -- ▶️ Plays (games people actually try) -----------------------------
  ('first_bite','First Bite','A game got 10 plays.','plays','creator','c_best_plays',10,1,301),
  ('sample_platter','Sample Platter','A game got 100 plays.','plays','creator','c_best_plays',100,2,302),
  ('click_magnet','Click Magnet','A game got 500 plays.','plays','creator','c_best_plays',500,3,303),
  ('crowd_pleaser','Crowd Pleaser','A game got 1,000 plays.','plays','creator','c_best_plays',1000,4,304),
  ('arcade_cabinet','Arcade Cabinet','A game got 5,000 plays.','plays','creator','c_best_plays',5000,5,305),

  -- ⏱️ Playtime (games people stay in) -------------------------------
  ('time_nibble','Time Nibble','One hour played across your games.','playtime','creator','c_total_playtime',3600,1,401),
  ('time_sink','Time Sink','Ten hours played across your games.','playtime','creator','c_total_playtime',36000,2,402),
  ('time_vampire','Time Vampire','100 hours played across your games.','playtime','creator','c_total_playtime',360000,3,403),
  ('productivity_killer','Productivity Killer','500 hours played across your games.','playtime','creator','c_total_playtime',1800000,4,404),
  ('night_gone','Where Did My Night Go?','1,000 hours played across your games.','playtime','creator','c_total_playtime',3600000,5,405),

  -- ☠️ Cursed Energy (deliberate skull reacts, NOT downvotes) --------
  ('cursed_chef','Cursed Chef','A game got 10 skulls.','cursed','creator','c_best_cursed',10,1,501),
  ('slightly_haunted','Slightly Haunted','A game got 25 skulls.','cursed','creator','c_best_cursed',25,2,502),
  ('lab_accident','Lab Accident','A game got 50 skulls.','cursed','creator','c_best_cursed',50,3,503),
  ('deeply_unwell','Deeply Unwell','A game got 100 skulls.','cursed','creator','c_best_cursed',100,4,504),
  ('cursed_artifact','Cursed Artifact','A game got 250 skulls.','cursed','creator','c_best_cursed',250,5,505),

  -- ⭐ Combos (cursed slop becomes legendary) ------------------------
  ('house_special','House Special','100+ plays, +10 votes, and 10+ skulls on one game.','combo','creator','c_combo_house',1,1,601),
  ('beautiful_disaster','Beautiful Disaster','500+ plays, +50 votes, and 50+ skulls on one game.','combo','creator','c_combo_disaster',1,2,602),
  ('beloved_abomination','Beloved Abomination','1,000+ plays, +100 votes, and 100+ skulls on one game.','combo','creator','c_combo_abomination',1,3,603),

  -- 📈 Leaderboard Glory (best rank reached; lower is better) --------
  ('on_the_board','On the Board','Reached the top 25 of a leaderboard.','leaderboard','creator','c_best_rank',25,1,701),
  ('hot_slop','Hot Slop','Reached the top 10 of a leaderboard.','leaderboard','creator','c_best_rank',10,2,702),
  ('bronze_ladle','Bronze Ladle','Reached #3 on a leaderboard.','leaderboard','creator','c_best_rank',3,3,703),
  ('silver_ladle','Silver Ladle','Reached #2 on a leaderboard.','leaderboard','creator','c_best_rank',2,4,704),
  ('top_of_slop','Top of the Slop','Reached #1 on a leaderboard.','leaderboard','creator','c_best_rank',1,5,705),

  -- 👀 Patron: games played ------------------------------------------
  ('slop_taster','Slop Taster','Played your first game.','patron_play','player','p_games_played',1,1,801),
  ('sampler_platter','Sampler Platter','Played 10 different games.','patron_play','player','p_games_played',10,2,802),
  ('slop_connoisseur','Slop Connoisseur','Played 50 different games.','patron_play','player','p_games_played',50,3,803),
  ('brain_rot_sommelier','Brain Rot Sommelier','Played 100 different games.','patron_play','player','p_games_played',100,4,804),

  -- 🗳️ Patron: votes cast --------------------------------------------
  ('first_ballot','First Ballot','Cast your first vote.','patron_vote','player','p_votes_cast',1,1,901),
  ('taste_maker','Taste Maker','Cast 25 votes.','patron_vote','player','p_votes_cast',25,2,902),
  ('kingmaker','Kingmaker','Cast 100 votes.','patron_vote','player','p_votes_cast',100,3,903),

  -- ☠️ Patron: cursed reacts given -----------------------------------
  ('curse_curious','Curse Curious','Handed out 5 cursed reacts.','patron_curse','player','p_cursed_given',5,1,1001),
  ('curse_detector','Curse Detector','Handed out 25 cursed reacts.','patron_curse','player','p_cursed_given',25,2,1002),
  ('curse_lord','Curse Lord','Handed out 100 cursed reacts.','patron_curse','player','p_cursed_given',100,3,1003),

  -- 💬 Patron: comments ----------------------------------------------
  ('first_heckle','First Heckle','Left your first comment.','patron_comment','player','p_comments_made',1,1,1101),
  ('peanut_gallery','Peanut Gallery','Left 10 comments.','patron_comment','player','p_comments_made',10,2,1102),
  ('town_crier','Town Crier','Left 50 comments.','patron_comment','player','p_comments_made',50,3,1103)
on conflict (code) do update set
  name        = excluded.name,
  description = excluded.description,
  category    = excluded.category,
  audience    = excluded.audience,
  metric      = excluded.metric,
  threshold   = excluded.threshold,
  tier        = excluded.tier,
  sort        = excluded.sort;

-- ============================================================
-- 3. The metric engine: every number an achievement can measure, for one user,
--    in a single jsonb. Creator metrics (c_*) treat the user as the game's
--    author; player metrics (p_*) treat them as the actor.
-- ============================================================
create or replace function public.get_user_metrics(p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with cg as (
    select
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ),
  rnk as (
    select min(r) as best from (
      select row_number() over (order by best_score desc) r, creator_id
        from public.get_creator_leaderboard('top', 'all')
      union all
      select row_number() over (order by total_playtime_seconds desc), creator_id
        from public.get_creator_leaderboard('playtime', 'all')
      union all
      select row_number() over (order by best_cursed desc), creator_id
        from public.get_creator_leaderboard('cursed', 'all')
    ) s
    where s.creator_id = p_user
  )
  select jsonb_build_object(
    'c_games',             (select count(*) from cg),
    'c_best_score',        (select coalesce(max(score), 0) from cg),
    'c_total_score',       (select coalesce(sum(score), 0) from cg),
    'c_best_plays',        (select coalesce(max(plays), 0) from cg),
    'c_total_playtime',    (select coalesce(sum(pt), 0) from cg),
    'c_best_cursed',       (select coalesce(max(cursed), 0) from cg),
    'c_combo_house',       (select case when bool_or(plays >= 100 and score >= 10 and cursed >= 10) then 1 else 0 end from cg),
    'c_combo_disaster',    (select case when bool_or(plays >= 500 and score >= 50 and cursed >= 50) then 1 else 0 end from cg),
    'c_combo_abomination', (select case when bool_or(plays >= 1000 and score >= 100 and cursed >= 100) then 1 else 0 end from cg),
    'c_best_rank',         coalesce((select best from rnk), 9999),
    'p_games_played',      (select count(distinct pl.game_id) from public.plays pl where pl.player_id = p_user),
    'p_votes_cast',        (select count(*) from public.votes v where v.voter_id = p_user),
    'p_cursed_given',      (select count(*) from public.reactions r where r.user_id = p_user and r.kind = 'cursed'),
    'p_comments_made',     (select count(*) from public.comments c where c.author_id = p_user)
  );
$$;

-- ============================================================
-- 4. Grant every achievement whose threshold the user has met (idempotent).
--    Leaderboard is inverse (rank <= threshold); everything else is >=.
-- ============================================================
create or replace function public.sync_achievements(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb;
begin
  m := public.get_user_metrics(p_user);

  insert into public.user_achievements (user_id, achievement_id)
  select p_user, a.id
  from public.achievements a
  where a.metric is not null
    and (m ? a.metric)
    and case
      when a.category = 'leaderboard'
        then (m ->> a.metric)::numeric > 0 and (m ->> a.metric)::numeric <= a.threshold
      else (m ->> a.metric)::numeric >= a.threshold
    end
  on conflict do nothing;
end;
$$;

-- Migration 11's hardcoded progress reader is replaced by get_user_metrics().
drop function if exists public.get_achievement_progress(uuid);

-- GAMESLOP migration 25: rarity recalibration (4 → 5 tiers, per-rung rarity)
--
-- Rarity stops being a property of the CATEGORY and becomes a property of the
-- RUNG: every full category is now a Common→Rare→Epic→Legendary→Mythic ladder
-- (rarity 1–5), so deeper = rarer and a 5-rung category's capstone is red.
-- Most categories are reshaped to exactly 5 rungs; Combos becomes a full ladder
-- (+2 new metrics), Reign becomes a throne-endurance ladder, Cult Classics a
-- curated longevity grab-bag, and Scouting stays the deliberate 2-rung
-- (Legendary + Mythic) exception. Top thresholds are pushed hard so Mythic stays
-- a genuine grind even though ~16 capstones exist.
--
-- sync_achievements() is unchanged (generic). get_user_metrics() gains the two
-- new combo flags and drops two now-unused metrics (c_total_score, c_top10_days).

-- ============================================================
-- 1. Per-achievement rarity (1 = Common … 5 = Mythic)
-- ============================================================
alter table public.achievements
  add column if not exists rarity smallint not null default 1;

-- ============================================================
-- 2. Metric engine: +c_combo_local, +c_combo_masterpiece; −c_total_score,
--    −c_top10_days. Everything else is identical to migration 14.
-- ============================================================
create or replace function public.get_user_metrics(p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with cg as (  -- one row per published game the user authored
    select
      g.id, g.published_at,
      (select count(*) from public.plays p where p.game_id = g.id) as plays,
      (select coalesce(sum(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as pt,
      (select count(*) from public.reactions r where r.game_id = g.id and r.kind = 'cursed') as cursed,
      (select coalesce(sum(v.value), 0) from public.votes v where v.game_id = g.id) as score,
      (select count(*) from public.comments c where c.game_id = g.id) as comments,
      (select count(*) from public.shares s where s.game_id = g.id) as shares,
      (select coalesce(avg(p.seconds_played), 0) from public.plays p where p.game_id = g.id) as avg_session,
      (select count(*) from public.plays p
        where p.game_id = g.id and g.published_at is not null
          and p.created_at > g.published_at + interval '7 days') as late_plays,
      (select count(*) from (
        select p.player_id from public.plays p
        where p.game_id = g.id and p.player_id is not null
        group by p.player_id having count(*) >= 2
      ) rp) as repeat_players
    from public.games g
    where g.creator_id = p_user and g.status = 'published'
  ),
  cg_avg as (select coalesce(max(avg_session), 0) as best_avg from cg where plays >= 5),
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
  ),
  weeks as (
    select distinct date_trunc('week', published_at)::date as wk
    from public.games
    where creator_id = p_user and status = 'published' and published_at is not null
  ),
  week_streak as (
    -- gaps-and-islands: consecutive weeks share a constant (wk - n*7) anchor
    select coalesce(max(cnt), 0) as longest from (
      select count(*) as cnt from (
        select wk, (wk - ((row_number() over (order by wk))::int * 7)) as grp from weeks
      ) s group by grp
    ) t
  ),
  throne as (
    select count(distinct date_trunc('hour', captured_at)) as hours
    from public.leaderboard_snapshots where creator_id = p_user and rank = 1
  )
  select jsonb_build_object(
    -- creator: core
    'c_games',             (select count(*) from cg),
    'c_best_score',        (select coalesce(max(score), 0) from cg),
    'c_best_plays',        (select coalesce(max(plays), 0) from cg),
    'c_total_playtime',    (select coalesce(sum(pt), 0) from cg),
    'c_best_cursed',       (select coalesce(max(cursed), 0) from cg),
    -- creator: combos (same-game triple-gates — full Common→Mythic ladder)
    'c_combo_house',       (select case when bool_or(plays >= 100  and score >= 10  and cursed >= 10)  then 1 else 0 end from cg),
    'c_combo_local',       (select case when bool_or(plays >= 200  and score >= 25  and cursed >= 25)  then 1 else 0 end from cg),
    'c_combo_disaster',    (select case when bool_or(plays >= 500  and score >= 50  and cursed >= 50)  then 1 else 0 end from cg),
    'c_combo_abomination', (select case when bool_or(plays >= 1000 and score >= 100 and cursed >= 100) then 1 else 0 end from cg),
    'c_combo_masterpiece', (select case when bool_or(plays >= 5000 and score >= 250 and cursed >= 250) then 1 else 0 end from cg),
    'c_best_rank',         coalesce((select best from rnk), 9999),
    -- creator: phase 2
    'c_best_comments',     (select coalesce(max(comments), 0) from cg),
    'c_best_shares',       (select coalesce(max(shares), 0) from cg),
    'c_best_avg_session',  (select best_avg from cg_avg),
    'c_late_bloomer',      (select case when bool_or(late_plays >= 10) then 1 else 0 end from cg),
    'c_cult_following',    (select coalesce(max(repeat_players), 0) from cg),
    'c_weeks_streak',      (select longest from week_streak),
    'c_throne_hours',      (select hours from throne),
    -- player
    'p_games_played',      (select count(distinct pl.game_id) from public.plays pl where pl.player_id = p_user),
    'p_votes_cast',        (select count(*) from public.votes v where v.voter_id = p_user),
    'p_cursed_given',      (select count(*) from public.reactions r where r.user_id = p_user and r.kind = 'cursed'),
    'p_comments_made',     (select count(*) from public.comments c where c.author_id = p_user),
    'p_scout',             (select case when bool_or(
                              (select coalesce(sum(v2.value), 0) from public.votes v2
                                 where v2.game_id = uv.game_id and v2.created_at <= uv.created_at) < 10
                              and (select coalesce(sum(v3.value), 0) from public.votes v3
                                 where v3.game_id = uv.game_id) >= 100) then 1 else 0 end
                            from public.votes uv where uv.voter_id = p_user and uv.value = 1),
    'p_prophet',           (select case when bool_or(
                              (select count(*) from public.plays p2
                                 where p2.game_id = uv.game_id and p2.created_at <= uv.created_at) < 100
                              and (select count(*) from public.plays p3
                                 where p3.game_id = uv.game_id) >= 1000) then 1 else 0 end
                            from public.votes uv where uv.voter_id = p_user and uv.value = 1)
  );
$$;

-- ============================================================
-- 3. The recalibrated catalog. Upsert by code (existing earned rows survive;
--    sync only ever grants, so raising a threshold never claws a trophy back).
--    Columns: code,name,description,category,audience,metric,threshold,tier,rarity,sort
-- ============================================================
insert into public.achievements
  (code, name, description, category, audience, metric, threshold, tier, rarity, sort)
values
  -- 🍳 Serving Slop (c_games) ---------------------------------------
  ('first_serve','Fry Cook','Served your first game.','serving','creator','c_games',1,1,1,101),
  ('seasoned_slopper','Seasoned Slopper','Served three games.','serving','creator','c_games',3,2,2,102),
  ('kitchen_menace','Kitchen Menace','Served ten games. The health inspector is concerned.','serving','creator','c_games',10,3,3,103),
  ('prompt_alchemist','Prompt Alchemist','Served 30 games of questionable matter.','serving','creator','c_games',30,4,4,104),
  ('slop_baron','Slop Baron','Served 100 games. You own the slop mines.','serving','creator','c_games',100,5,5,105),

  -- 🌱 Reputation (c_best_score, best single game) ------------------
  ('certified_fresh','Certified Fresh','A game reached +10 votes.','votes','creator','c_best_score',10,1,1,201),
  ('crowd_favorite','Crowd Favorite','A game reached +25 votes.','votes','creator','c_best_score',25,2,2,202),
  ('house_favorite','House Favorite','A game reached +75 votes.','votes','creator','c_best_score',75,3,3,203),
  ('actually_good','Actually Good?','A game reached +250 votes.','votes','creator','c_best_score',250,4,4,204),
  ('hall_of_slop','Hall of Slop','A game reached +500 votes.','votes','creator','c_best_score',500,5,5,205),

  -- ▶️ Plays (c_best_plays) ----------------------------------------
  ('first_bite','First Bite','A game got 25 plays.','plays','creator','c_best_plays',25,1,1,301),
  ('sample_platter','Sample Platter','A game got 100 plays.','plays','creator','c_best_plays',100,2,2,302),
  ('click_magnet','Click Magnet','A game got 500 plays.','plays','creator','c_best_plays',500,3,3,303),
  ('crowd_pleaser','Crowd Pleaser','A game got 2,000 plays.','plays','creator','c_best_plays',2000,4,4,304),
  ('arcade_cabinet','Arcade Cabinet','A game got 10,000 plays.','plays','creator','c_best_plays',10000,5,5,305),

  -- ⏱️ Playtime (c_total_playtime, seconds) ------------------------
  ('time_nibble','Time Nibble','One hour played across your games.','playtime','creator','c_total_playtime',3600,1,1,401),
  ('time_sink','Time Sink','Ten hours played across your games.','playtime','creator','c_total_playtime',36000,2,2,402),
  ('time_vampire','Time Vampire','100 hours played across your games.','playtime','creator','c_total_playtime',360000,3,3,403),
  ('productivity_killer','Productivity Killer','500 hours played across your games.','playtime','creator','c_total_playtime',1800000,4,4,404),
  ('night_gone','Where Did My Night Go?','1,000 hours played across your games.','playtime','creator','c_total_playtime',3600000,5,5,405),

  -- ☠️ Cursed Energy (c_best_cursed, skull reacts) -----------------
  ('cursed_chef','Cursed Chef','A game got 10 skulls.','cursed','creator','c_best_cursed',10,1,1,501),
  ('slightly_haunted','Slightly Haunted','A game got 25 skulls.','cursed','creator','c_best_cursed',25,2,2,502),
  ('lab_accident','Lab Accident','A game got 50 skulls.','cursed','creator','c_best_cursed',50,3,3,503),
  ('deeply_unwell','Deeply Unwell','A game got 150 skulls.','cursed','creator','c_best_cursed',150,4,4,504),
  ('cursed_artifact','Cursed Artifact','A game got 400 skulls.','cursed','creator','c_best_cursed',400,5,5,505),

  -- ⭐ Combos (same-game plays + votes + skulls) -------------------
  ('house_special','House Special','100+ plays, +10 votes, and 10+ skulls on one game.','combo','creator','c_combo_house',1,1,1,601),
  ('local_legend','Local Legend','200+ plays, +25 votes, and 25+ skulls on one game.','combo','creator','c_combo_local',1,2,2,602),
  ('beautiful_disaster','Beautiful Disaster','500+ plays, +50 votes, and 50+ skulls on one game.','combo','creator','c_combo_disaster',1,3,3,603),
  ('beloved_abomination','Beloved Abomination','1,000+ plays, +100 votes, and 100+ skulls on one game.','combo','creator','c_combo_abomination',1,4,4,604),
  ('cursed_masterpiece','Cursed Masterpiece','5,000+ plays, +250 votes, and 250+ skulls on one game.','combo','creator','c_combo_masterpiece',1,5,5,605),

  -- 📈 Leaderboard Glory (c_best_rank; lower is better) ------------
  ('on_the_board','On the Board','Reached the top 25 of a leaderboard.','leaderboard','creator','c_best_rank',25,1,1,701),
  ('hot_slop','Hot Slop','Reached the top 10 of a leaderboard.','leaderboard','creator','c_best_rank',10,2,2,702),
  ('bronze_ladle','Bronze Ladle','Reached #3 on a leaderboard.','leaderboard','creator','c_best_rank',3,3,3,703),
  ('silver_ladle','Silver Ladle','Reached #2 on a leaderboard.','leaderboard','creator','c_best_rank',2,4,4,704),
  ('top_of_slop','Top of the Slop','Reached #1 on a leaderboard.','leaderboard','creator','c_best_rank',1,5,5,705),

  -- 💬 Discussion (c_best_comments) --------------------------------
  ('opening_remarks','Opening Remarks','A game drew 5 comments.','community','creator','c_best_comments',5,1,1,1201),
  ('comment_bait','Comment Bait','A game drew 25 comments.','community','creator','c_best_comments',25,2,2,1202),
  ('heated_thread','Heated Thread','A game drew 75 comments.','community','creator','c_best_comments',75,3,3,1203),
  ('thread_starter','Thread Starter','A game drew 200 comments.','community','creator','c_best_comments',200,4,4,1204),
  ('discourse_generator','Discourse Generator','A game drew 500 comments.','community','creator','c_best_comments',500,5,5,1205),

  -- 🕯️ Cult Classics (longevity grab-bag) -------------------------
  ('sticky_slop','Sticky Slop','A game averaged over 3 minutes a session.','cult','creator','c_best_avg_session',180,1,1,1301),
  ('why_still_playing','Why Am I Still Playing?','A game averaged over 5 minutes a session.','cult','creator','c_best_avg_session',300,2,2,1302),
  ('sleeper_hit','Sleeper Hit','A game kept pulling plays a week after launch.','cult','creator','c_late_bloomer',1,3,3,1303),
  ('cult_following','Cult Following','25 players came back for seconds of one game.','cult','creator','c_cult_following',25,4,4,1304),
  ('certified_classic','Certified Classic','100 players came back for seconds of one game.','cult','creator','c_cult_following',100,5,5,1305),

  -- 🔁 Streaks (c_weeks_streak) ------------------------------------
  ('back_in_kitchen','Back in the Kitchen','Served games two weeks running.','streak','creator','c_weeks_streak',2,1,1,1401),
  ('weekly_special','Weekly Special','Served games four weeks running.','streak','creator','c_weeks_streak',4,2,2,1402),
  ('regular_service','Regular Service','Served games eight weeks running.','streak','creator','c_weeks_streak',8,3,3,1403),
  ('open_kitchen','Open Kitchen','Served games sixteen weeks running.','streak','creator','c_weeks_streak',16,4,4,1404),
  ('kitchen_never_closes','The Kitchen Never Closes','Served games thirty weeks running.','streak','creator','c_weeks_streak',30,5,5,1405),

  -- 📤 Shares (c_best_shares) --------------------------------------
  ('passed_around','Passed Around','A game was shared by 3 people.','shares','creator','c_best_shares',3,1,1,1501),
  ('word_of_mouth','Word of Mouth','A game was shared by 10 people.','shares','creator','c_best_shares',10,2,2,1502),
  ('group_chat_escapee','Group Chat Escapee','A game was shared by 30 people.','shares','creator','c_best_shares',30,3,3,1503),
  ('making_rounds','Making the Rounds','A game was shared by 100 people.','shares','creator','c_best_shares',100,4,4,1504),
  ('gone_viral','Gone Viral','A game was shared by 350 people.','shares','creator','c_best_shares',350,5,5,1505),

  -- 👑 Reign (c_throne_hours — cumulative hours held at #1) --------
  ('touched_crown','Touched the Crown','Spent an hour at #1 on a leaderboard.','reign','creator','c_throne_hours',1,1,1,1601),
  ('warming_throne','Warming the Throne','Logged 6 hours at #1 on a leaderboard.','reign','creator','c_throne_hours',6,2,2,1602),
  ('held_throne','Held the Throne','Logged 24 hours at #1 on a leaderboard.','reign','creator','c_throne_hours',24,3,3,1603),
  ('long_live_slop','Long Live the Slop','Logged a full week (168h) at #1.','reign','creator','c_throne_hours',168,4,4,1604),
  ('slop_dynasty','Slop Dynasty','Logged a full month (720h) at #1.','reign','creator','c_throne_hours',720,5,5,1605),

  -- 👀 Patron: games played (p_games_played) -----------------------
  ('slop_taster','Slop Taster','Played your first game.','patron_play','player','p_games_played',1,1,1,801),
  ('sampler_platter','Sampler Platter','Played 10 different games.','patron_play','player','p_games_played',10,2,2,802),
  ('slop_connoisseur','Slop Connoisseur','Played 50 different games.','patron_play','player','p_games_played',50,3,3,803),
  ('brain_rot_sommelier','Brain Rot Sommelier','Played 100 different games.','patron_play','player','p_games_played',100,4,4,804),
  ('completionist','Completionist','Played 250 different games.','patron_play','player','p_games_played',250,5,5,805),

  -- 🗳️ Patron: votes cast (p_votes_cast) ---------------------------
  ('first_ballot','First Ballot','Cast your first vote.','patron_vote','player','p_votes_cast',1,1,1,901),
  ('taste_maker','Taste Maker','Cast 25 votes.','patron_vote','player','p_votes_cast',25,2,2,902),
  ('kingmaker','Kingmaker','Cast 100 votes.','patron_vote','player','p_votes_cast',100,3,3,903),
  ('ballot_stuffer','Stuffed the Ballot Box','Cast 350 votes.','patron_vote','player','p_votes_cast',350,4,4,904),
  ('voice_of_people','Voice of the People','Cast 1,000 votes.','patron_vote','player','p_votes_cast',1000,5,5,905),

  -- ☠️ Patron: cursed reacts given (p_cursed_given) ----------------
  ('curse_curious','Curse Curious','Handed out 5 cursed reacts.','patron_curse','player','p_cursed_given',5,1,1,1001),
  ('curse_detector','Curse Detector','Handed out 25 cursed reacts.','patron_curse','player','p_cursed_given',25,2,2,1002),
  ('curse_lord','Curse Lord','Handed out 100 cursed reacts.','patron_curse','player','p_cursed_given',100,3,3,1003),
  ('curse_bringer','Curse Bringer','Handed out 300 cursed reacts.','patron_curse','player','p_cursed_given',300,4,4,1004),
  ('curse_sovereign','Sovereign of Curses','Handed out 1,000 cursed reacts.','patron_curse','player','p_cursed_given',1000,5,5,1005),

  -- 💬 Patron: comments (p_comments_made) --------------------------
  ('first_heckle','First Heckle','Left your first comment.','patron_comment','player','p_comments_made',1,1,1,1101),
  ('peanut_gallery','Peanut Gallery','Left 10 comments.','patron_comment','player','p_comments_made',10,2,2,1102),
  ('town_crier','Town Crier','Left 50 comments.','patron_comment','player','p_comments_made',50,3,3,1103),
  ('comment_warlord','Comment Warlord','Left 200 comments.','patron_comment','player','p_comments_made',200,4,4,1104),
  ('the_discourse','The Discourse Itself','Left 750 comments.','patron_comment','player','p_comments_made',750,5,5,1105),

  -- 🔭 Scouting (player — early-taste prophecy; the 2-rung exception)
  ('talent_scout','Talent Scout','Upvoted a game before +10 — it later hit +100.','scout','player','p_scout',1,1,4,1701),
  ('early_prophet','Early Prophet','Upvoted a game before 100 plays — it went on to 1,000.','scout','player','p_prophet',1,2,5,1702)
on conflict (code) do update set
  name        = excluded.name,
  description = excluded.description,
  category    = excluded.category,
  audience    = excluded.audience,
  metric      = excluded.metric,
  threshold   = excluded.threshold,
  tier        = excluded.tier,
  rarity      = excluded.rarity,
  sort        = excluded.sort;

-- ============================================================
-- 4. Retire dead codes (earned rows cascade away — keeping the base clean).
--      line_cook, slop_factory  — trimmed Serving from 7 rungs to 5
--      public_menace            — career-total-votes axis dropped
--      slop_monument            — Reign is now a throne-hours ladder
-- ============================================================
delete from public.achievements
where code in ('line_cook', 'slop_factory', 'public_menace', 'slop_monument');

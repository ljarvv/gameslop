-- GAMESLOP migration 14: Phase-2 metrics + achievements
--
-- Extends get_user_metrics() with everything the new categories measure:
--   Discussion (comments), Cult Classics (avg session / late bloomers / repeat
--   players), Streaks (consecutive publishing weeks), Shares, Reign (snapshot
--   history), and player Scouting (early-upvote prophecy).
-- sync_achievements() is already generic — no change needed; it grants any row
-- whose threshold the recomputed metrics meet.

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
  ),
  top10 as (
    select count(distinct captured_at::date) as days
    from public.leaderboard_snapshots where creator_id = p_user and rank <= 10
  ),
  scout as (
    select
      bool_or(
        (select coalesce(sum(v2.value), 0) from public.votes v2
           where v2.game_id = uv.game_id and v2.created_at <= uv.created_at) < 10
        and (select coalesce(sum(v3.value), 0) from public.votes v3
           where v3.game_id = uv.game_id) >= 100
      ) as is_scout,
      bool_or(
        (select count(*) from public.plays p2
           where p2.game_id = uv.game_id and p2.created_at <= uv.created_at) < 100
        and (select count(*) from public.plays p3
           where p3.game_id = uv.game_id) >= 1000
      ) as is_prophet
    from public.votes uv
    where uv.voter_id = p_user and uv.value = 1
  )
  select jsonb_build_object(
    -- creator: core (Phase 1)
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
    -- creator: Phase 2
    'c_best_comments',     (select coalesce(max(comments), 0) from cg),
    'c_best_shares',       (select coalesce(max(shares), 0) from cg),
    'c_best_avg_session',  (select best_avg from cg_avg),
    'c_late_bloomer',      (select case when bool_or(late_plays >= 10) then 1 else 0 end from cg),
    'c_cult_following',    (select coalesce(max(repeat_players), 0) from cg),
    'c_weeks_streak',      (select longest from week_streak),
    'c_throne_hours',      (select hours from throne),
    'c_top10_days',        (select days from top10),
    -- player: core (Phase 1)
    'p_games_played',      (select count(distinct pl.game_id) from public.plays pl where pl.player_id = p_user),
    'p_votes_cast',        (select count(*) from public.votes v where v.voter_id = p_user),
    'p_cursed_given',      (select count(*) from public.reactions r where r.user_id = p_user and r.kind = 'cursed'),
    'p_comments_made',     (select count(*) from public.comments c where c.author_id = p_user),
    -- player: Phase 2
    'p_scout',             (select case when bool_or(is_scout) then 1 else 0 end from scout),
    'p_prophet',           (select case when bool_or(is_prophet) then 1 else 0 end from scout)
  );
$$;

-- ============================================================
-- Phase-2 catalog. Upsert by code (existing earned rows survive).
-- ============================================================
insert into public.achievements
  (code, name, description, category, audience, metric, threshold, tier, sort)
values
  -- 💬 Discussion (comments on a game) -------------------------------
  ('comment_bait','Comment Bait','A game drew 25 comments.','community','creator','c_best_comments',25,1,1201),
  ('thread_starter','Thread Starter','A game drew 100 comments.','community','creator','c_best_comments',100,2,1202),
  ('discourse_generator','Discourse Generator','A game drew 250 comments.','community','creator','c_best_comments',250,3,1203),

  -- 🕯️ Cult Classics (sticky, replayable, slow-burn) ----------------
  ('sticky_slop','Sticky Slop','A game averaged over 3 minutes a session.','cult','creator','c_best_avg_session',180,1,1301),
  ('why_still_playing','Why Am I Still Playing?','A game averaged over 5 minutes a session.','cult','creator','c_best_avg_session',300,2,1302),
  ('sleeper_hit','Sleeper Hit','A game kept pulling plays a week after launch.','cult','creator','c_late_bloomer',1,3,1303),
  ('cult_following','Cult Following','10 players came back for seconds of one game.','cult','creator','c_cult_following',10,4,1304),

  -- 🔁 Streaks (consistency) -----------------------------------------
  ('back_in_kitchen','Back in the Kitchen','Served games two weeks running.','streak','creator','c_weeks_streak',2,1,1401),
  ('weekly_special','Weekly Special','Served games four weeks running.','streak','creator','c_weeks_streak',4,2,1402),

  -- 📤 Shares (viral loop) -------------------------------------------
  ('passed_around','Passed Around','A game was shared by 5 people.','shares','creator','c_best_shares',5,1,1501),
  ('group_chat_escapee','Group Chat Escapee','A game was shared by 25 people.','shares','creator','c_best_shares',25,2,1502),

  -- 👑 Reign (leaderboard endurance, from snapshots) -----------------
  ('held_throne','Held the Throne','Logged 24 hours at #1 on a leaderboard.','reign','creator','c_throne_hours',24,1,1601),
  ('slop_monument','Slop Monument','Held a top-10 spot across a full week.','reign','creator','c_top10_days',7,2,1602),

  -- 🔭 Scouting (player — rewarding early taste) ----------------------
  ('talent_scout','Talent Scout','Upvoted a game before +10 — it later hit +100.','scout','player','p_scout',1,1,1701),
  ('early_prophet','Early Prophet','Upvoted a game before 100 plays — it went on to 1,000.','scout','player','p_prophet',1,2,1702)
on conflict (code) do update set
  name        = excluded.name,
  description = excluded.description,
  category    = excluded.category,
  audience    = excluded.audience,
  metric      = excluded.metric,
  threshold   = excluded.threshold,
  tier        = excluded.tier,
  sort        = excluded.sort;

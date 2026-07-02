-- GAMESLOP migration 48: fan-in indexes for the profile-page RPCs.
--
-- The profile page runs get_profile_stats + get_user_metrics (and, owner-only now,
-- sync_achievements) which fan IN on player-side columns — "all of this user's plays /
-- votes / reactions / comments" — and run windowed (created_at >= since) per-game
-- aggregates inside get_creator_board / get_games_feed. The schema only ever indexed the
-- game_id side (plays_game_idx, the votes/reactions PKs lead with game_id, comments_game_idx),
-- so every player-side scan and every windowed scan was a SEQUENTIAL SCAN of the child table.
--
-- These indexes are PURE speedups: additive, idempotent (if not exists), zero behaviour
-- change. They don't alter any function or result — they just give the planner a covering
-- index for the WHERE clauses the existing RPCs already issue. Safe to apply anytime.
--
-- Notes on what's intentionally NOT added (already covered by an existing index/constraint):
--   • votes(game_id, …), reactions(game_id, …), shares(game_id, …)  → covered by the
--     game_id-leading PK / UNIQUE on each table.
--   • plays(game_id), comments(game_id, created_at)                  → plays_game_idx,
--     comments_game_idx already exist.
--
-- On a large, write-busy table prefer `create index concurrently` (must run OUTSIDE a
-- transaction). GameSlop's tables are small pre-launch, so a plain build (brief lock) is
-- fine; swap to concurrently later if these tables grow hot.

-- Player-side fan-in: "everything THIS user did" (drives player stat cells + p_* metrics).
create index if not exists plays_player_idx     on public.plays     (player_id);          -- player_plays, player_playtime, p_games_played
create index if not exists votes_voter_idx      on public.votes     (voter_id);           -- p_votes_cast, scout/prophet
create index if not exists reactions_user_idx   on public.reactions (user_id, kind);      -- p_cursed_given, favorites (loved)
create index if not exists comments_author_idx  on public.comments  (author_id);          -- p_comments_made

-- Windowed per-game aggregates: the get_creator_board / get_games_feed lateral subqueries
-- filter "this game's rows since <window>", so pair game_id with created_at.
create index if not exists plays_game_time_idx  on public.plays     (game_id, created_at);
create index if not exists votes_game_time_idx  on public.votes     (game_id, created_at);
create index if not exists reactions_game_kind_time_idx on public.reactions (game_id, kind, created_at);

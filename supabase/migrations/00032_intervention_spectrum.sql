-- 00032_intervention_spectrum.sql
-- The intervention spectrum — how much of GameSlop's framing machinery a hosted
-- code game opts into. Two presets plus granular escape hatches:
--
--   intervention_level
--     'cabinet' (default) — full machinery: world-lock, dpr-shim, zoom-block,
--                           lockview, letterbox. What every game gets today.
--     'raw'              — passthrough: route the game through the existing
--                           URL-game fill path; none of the machinery; native
--                           reflow. For polished games that frame themselves.
--
--   frame_overrides — optional comma-list of granular relaxations for the
--                     in-between cases (a cabinet game that wants ONE thing loosened):
--                     allow_pinch_zoom, own_fullscreen, no_world_lock, no_letterbox.
--                     The token vocabulary is validated in the app (the editor only
--                     ever writes valid tokens); the CHECK here is just a loose
--                     shape-guard so the set can grow without a migration.
--
-- NOTE: world-lock is purely about a GAME'S OWN internal scoring (so a bigger
-- screen can't reveal more and grant an edge inside that game). It has NOTHING to
-- do with GameSlop's leaderboards, which rank engagement (plays/playtime/votes/
-- curses) and count every game identically regardless of framing. There is no
-- platform opt-out and none is added here.
--
-- Additive and non-destructive: both columns are nullable; existing rows stay NULL
-- and are resolved by the player's resolvers (intervention defaults to 'cabinet').
-- No function change needed — publish_revision (00031) now copies every column
-- generically, so these carry through promotion automatically. Apply after 00031.

alter table public.games add column if not exists intervention_level text;

-- New drafts default to 'cabinet' (full machinery, the safe default). Separate step
-- so EXISTING rows stay NULL (legacy → resolved to 'cabinet' by the resolver anyway).
alter table public.games alter column intervention_level set default 'cabinet';

alter table public.games drop constraint if exists games_intervention_level_check;
alter table public.games
  add constraint games_intervention_level_check
  check (intervention_level is null or intervention_level in ('cabinet', 'raw'));

alter table public.games add column if not exists frame_overrides text;

-- Loose shape-guard only: a comma-list of lowercase/underscore tokens (or NULL).
-- The real token vocabulary lives in the app so new overrides need no migration.
alter table public.games drop constraint if exists games_frame_overrides_check;
alter table public.games
  add constraint games_frame_overrides_check
  check (frame_overrides is null or frame_overrides ~ '^[a-z_]+(,[a-z_]+)*$');

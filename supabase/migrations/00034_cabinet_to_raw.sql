-- 00034_cabinet_to_raw.sql
-- Plank A: in-page framing is now ALWAYS Raw (GameSlop never reframes a game on the page).
-- Convert every hosted CODE game that was 'cabinet' (or a legacy NULL = treated as cabinet)
-- to 'raw', preserving its fullscreen behaviour via fov_mode:
--   - cabinet's fullscreen MAGNIFY is kept by setting fov_mode='magnify' ("Fill the screen"
--     in the editor) — so a fixed/dom game that filled the screen in fullscreen still does;
--   - a rare cabinet+expand game keeps fov_mode='expand' (fullscreen "as-is").
-- URL games are already 'raw'. Already-'raw' games are untouched (their fov_mode stands).
--
-- This re-renders ~existing served code games from cabinet to raw in-page (≈identical for
-- fluid/dom; cleaner for fixed — drops the cabinet scrollbar artifact). Spot-check after.

update public.games
  set fov_mode = case when fov_mode = 'expand' then 'expand' else 'magnify' end,
      intervention_level = 'raw'
  where source_type = 'code'
    and (intervention_level = 'cabinet' or intervention_level is null);

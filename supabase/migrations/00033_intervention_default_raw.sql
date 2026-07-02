-- 00033_intervention_default_raw.sql
-- Raw-by-default framing.
--
-- GameSlop is a neutral host: a game is shown exactly as the creator built it (Raw =
-- passthrough). The "Fit to screen" lever (intervention_level = 'cabinet') is opt-in,
-- for a game that would otherwise sit small. So new drafts now default to 'raw'.
--
-- Additive + reversible: only the column DEFAULT changes, for NEW rows. The CHECK from
-- 00032 already allows ('cabinet','raw'); existing rows keep their stored value, and a
-- legacy NULL is still resolved to 'cabinet' by gameIntervention(). Live games and
-- in-flight drafts are untouched.

alter table public.games alter column intervention_level set default 'raw';

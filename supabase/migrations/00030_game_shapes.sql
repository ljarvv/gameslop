-- 00030_game_shapes.sql
-- Widen the `orientations` vocabulary from {auto, widescreen, portrait} to the full
-- SHAPE menu: adds classic (4:3), square (1:1), and custom (the creator's exact
-- aspect, stored in the existing frame_w/frame_h). The player treats a declared
-- shape as a CABINET — a responsive game fills it, a fixed/page game is letterboxed
-- inside it — so ANY game can now offer multiple shapes, not just fluid ones.
--
-- Additive and non-destructive: only the CHECK constraint changes. Existing values
-- (auto/widescreen/portrait, or NULL) all still pass. frame_w/frame_h already exist
-- (00026) and are already carried through publish_revision, so 'custom' needs no new
-- column or function change. Apply AFTER 00028_game_orientations.sql.

alter table public.games drop constraint if exists games_orientations_check;
alter table public.games
  add constraint games_orientations_check
  check (
    orientations is null
    or orientations ~ '^(auto|widescreen|portrait|classic|square|custom)(,(auto|widescreen|portrait|classic|square|custom))*$'
  );

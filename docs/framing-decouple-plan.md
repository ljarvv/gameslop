# Framing display-options — decouple plan

Driven by Luke's real-device test of the 7-game corpus (see `test-corpus/`). The single
"Fit to screen" checkbox conflates **three** decisions; the corpus proved it can express
only 3 of 7 games optimally. The fix is to split the axes.

## Shipped (B + C, no migration)
- **gameFov decoupled** (`player.ts`): a raw code game can now be `fov_mode='magnify'` =
  "fill the screen in fullscreen" while staying raw in-page. URL games stay forced expand.
- **Fullscreen-only "Fill the screen" toggle** (`PreviewPage.tsx`): shown for raw code
  games; magnifies on fullscreen/pop-out only, in-page untouched. (Games 2 & 3.)
- **Auto-orientation decoupled** (`GamePlayer.tsx` detectedAR): a passthrough game's Auto
  follows the creator's declared orientation instead of a hardcoded landscape.

## Plank A1 — SHIPPED (2026-06-23, bulk-convert chosen)
- **In-page is always Raw.** The editor's in-page "Fit to screen" (cabinet) control is gone;
  the only display lever is the fullscreen-only "Fill the screen" toggle. `PreviewPage` load
  coerces any legacy `cabinet`/NULL game to `raw` + Fill-on (so it keeps its fullscreen
  magnify), and re-saves it concrete.
- **Migration `00034_cabinet_to_raw.sql`** (Luke runs): converts every served `cabinet`/NULL
  code game → `raw` + `fov_mode` magnify (or keeps expand for a rare cabinet+expand). Existing
  served games render unchanged until it's applied. **Spot-check the ~25 converted games.**
- The cabinet RENDERING path stays in `GamePlayer`/`recompute` (dormant) — not removed, to
  avoid a risky refactor; nothing produces cabinet anymore.

## Plank A — BUILT (2026-06-23)

> **The open A-questions below (A3 smart-magnify, A4 dpr-cap) + the best-fit
> orientation gap are now BUILT per the locked model in
> [`framing-fullscreen-model.md`](framing-fullscreen-model.md)** (build-clean,
> public player verified unchanged; editor + Serve-bake auth-gated, owner-verified).
> The control is outcome-named ("Fill the screen" / "Keep its shape"), defaults
> bake type-correct at Serve, best-fit games bake a concrete `custom` +
> `frame_w/frame_h`, and the A4 dpr-cap shipped on the `scaledTo` magnify path
> (fullscreen-only). The intermediate **"✨ Turn on Fill" suggestion** and the
> short-lived "fluid-only / read-only-for-fixed-dom" control variant were **REMOVED** —
> the type-correct auto-default + the universal Fill/Keep control (shown for every
> code game) replaced them. **A6** (internal rename `fov_mode`→`fill_fullscreen`) is
> the one deferred item — cosmetic, no behavior. The notes below are kept for history.

**A1. In-page = always Raw; drop the in-page cabinet.** The corpus shows no game wants
in-page upscaling. Two invariants Raw MUST preserve, or this regresses:
- a fixed canvas still scales-to-**box** (its `refWidth`/`scaledTo` path) — never native-
  tiny, and never fit-to-**exact-canvas** (that was game 2's scrollbar bug);
- a tall page still scroll-don't-shrink (the `MIN_PAGE_W` sliver rule).
Both already exist on the raw path — the work is *guaranteeing they survive*, plus re-homing
the cabinet's CSS-zoom magnifier onto the new fullscreen-fill lever (don't just delete it —
it's currently the only thing that magnifies a fixed game).

**A2. Detection-in-raw — SHIPPED (2026-06-23, editor-only, public provably unchanged).**
`detectShape` prop on GamePlayer (only PreviewPage passes it): runs the two probes even for a
raw game — `initialRegime` starts null, probes mount ALONGSIDE the visible raw frame (new
`(!detecting || rawCode)` render gate), feeding `onDetect`/`defaultPortrait` only; the raw
RENDER is untouched (recompute returns on `passthrough`). Public never passes it → raw stays
instant/detection-free there (VERIFIED: Turkey renders instantly w/ 0 probes; cabinet games
still detect; no console errors). Game 5: the editor's player now resolves Auto=Portrait, AND
PreviewPage's onDetect resolves a detected PORTRAIT into a concrete `orientations=['portrait']`
once (guarded) so the served game matches. Fill suggestion: a "✨ looks fixed-size → Turn on
Fill" hint when a game detects `fixed` and Fill is off (keyed on `fixed`, so it won't false-
fire on the dpr-coupled game 6 which detects fluid). REMAINING: best-fit/square DOM games
(corpus #3) still default widescreen when served — only portrait auto-resolves; the fuller
"resolve auto→concrete" is still owed.

**A3. Smart magnify suggestion.** Default the Fill toggle OFF; suggest ON when the game
"sits small when filled" — keyed on detected-fixed **and** detected-fluid-that-letterboxes
(NOT fixed-only: game 6 detects as *fluid*). Wrong suggestion is benign (a toggle to flip).

**A4. dpr cap on the magnify path.** Game 6 over-zooms on desktop CSS-zoom (the browser
raises real dpr, which dpr-coupled games misread). Bound it so an opted-in creator can't
reach "unplayable." (Raw's dpr-shim is off, so mobile/transform is already fine.)

**A5. Migration / back-compat.** Existing `intervention_level='cabinet'` rows (and NULL =
cabinet, `player.ts`) currently reframe in-page. Decide before dropping in-page cabinet: do
they become raw-in-page + fill-on? Data migration? This is the gating decision for A1.

**A6. Naming.** "magnify" already means the FOV world-lock and "Fit" the cabinet. The new
fullscreen control needs a distinct internal name (e.g. `fill_fullscreen`) to avoid collision.

## Regression suite
The 7 corpus games + their known optimal (in-page, fullscreen) end-states are the fixtures.
Lock them in (real-phone) before touching `recompute()` — especially before A2 ships.

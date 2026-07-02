# Fullscreen FOV + orientation — locked model

> **Status: BUILT (2026-06-23), build-clean, public player verified unchanged.**
> Designed by a 4-model design-review panel + adversarial critique, hand-verified
> against `GamePlayer.tsx` / `player.ts`, then implemented. Supersedes the open
> questions in [`framing-decouple-plan.md`](framing-decouple-plan.md) Plank A
> (A3/A4/A6 + the best-fit orientation gap). The editor control + Serve-bake are
> auth-gated → owner-verified; the public player is provably unchanged (raw renders
> detection-free, 0 probes; the shared `scaledTo` path is identical in-page).
>
> **Shipped:** `player.ts` `DetectRegime` + `defaultFov` + `bakeOrientation`;
> `GamePlayer` plumbs `regime` + true natural dims through `onDetect` and adds the
> fullscreen-only dpr cap on `scaledTo`; `PreviewPage` bakes type-correct
> `fov_mode` + orientation at Serve (incl. the zero-click default via
> `orientResolvedRef`/`framingTouchedRef`), shows the outcome-named **Fill the
> screen / Keep its shape** control (shown for EVERY code game, intent-mapped so
> "Fill" always fills for the game type; the default preselects the type-correct
> button), and round-trips a best-fit `custom` as **Auto · Best fit**. No new migration.
>
> **Known limit (game 5):** a *truly fluid* portrait game fills the landscape probe
> → detects landscape → defaults widescreen+Fill; auto-portrait can't be detected
> for a game that adapts to any container. The creator taps **Portrait** (one
> click) to lock it; that bakes `portrait`. Only a game whose canvas stays portrait
> even in the landscape probe auto-resolves portrait. See Risks.

The single "Fill the screen in fullscreen" checkbox conflated a **mechanism** with
an **intent**, and that mechanism inverts by game type (fixed: checked=fills,
unchecked=tiny; fluid-portrait: unchecked=fills, checked=bars). This model kills
that inversion and folds in the best-fit orientation gap.

## TL;DR (the decision)

- **Two-option, outcome-named control — "Fill the screen" / "Keep its shape"** —
  that never inverts, because the *default is baked type-correct at Serve* and both
  words are literally true on every game type they're offered for. `magnify` /
  `expand` / `cabinet` never surface in UI (**T1 killed**).
- **Two stored columns carry everything, both written concrete & non-NULL at
  Serve:** `fov_mode` (`expand`=Fill / `magnify`=Keep-shape) for the fullscreen
  continuation; `orientations` + `frame_w/frame_h` for the in-page shape. The
  public player runs **zero probes** and reads columns verbatim.
- **T3 (best-fit orientation) is one rule, load-bearing for more than square
  games:** every raw game renders on the public player through the `passthrough`
  branch at `scaledTo(cabAR, …)`, and public `detectedAR` can **only** be
  portrait-AR or landscape-AR — so **any game whose natural AR isn't ~16:9 or
  ~9:16 (square / 4:3 / page-tall) MUST be baked as a concrete `custom` token +
  `frame_w/frame_h`**, else it frames widescreen-with-bars. This includes corpus
  game **2** (4:3 fixed), not just 3 and 7.
- **T2 default:** a fluid game defaults to **Fill** (`expand`, reflow) — **except a
  portrait fluid game defaults to Keep its shape** (`magnify`, phone-on-desktop
  pillarbox), the composition the owner liked (game 5). Stream-Siege's intent is
  one click away on the same honest control.
- **One mandatory engine change:** a fullscreen-only device-pixel cap on the
  uncapped `scaledTo` magnify path, mirroring the existing
  `upCap = max(3, 3/dpr)`. This is the only thing bounding corpus game 6's runaway
  CSS-zoom over-zoom. **No new migration; reuse existing columns.**

## The model — two orthogonal axes, frozen at Serve

The public player is a pure read; both axes are decided once in the editor (the
only place that can detect) and written to stored columns at Serve.

### Axis 1 — Fullscreen continuation → `fov_mode`

| Stored `fov_mode` | Creator word | Player behavior (verified) |
|---|---|---|
| `expand` | **Fill the screen** | `GamePlayer.tsx:789` `setBox(null)` when `expand && (passthrough \|\| fluid)` → iframe gets the raw window; fluid reflows to fill, no bars. |
| `magnify` | **Keep its shape** | Falls past `:789`; raw game hits `:803` passthrough → `scaledTo(cabAR, refWidth('raw', cabAR))` → renders at the cabinet aspect, CSS-scales to fit. Fills when `cabAR ≈ screen AR`; pillarboxes otherwise. **Only path that scales a fixed canvas up — via `cabAR`, so `cabAR` must equal the canvas's true AR (Axis 2 / T3).** |

`gameFov()` (`player.ts:194-203`) is **unchanged**: `url→expand`; explicit value
wins; NULL→`raw?expand:magnify` (legacy only — Serve always writes concrete now).

**Default `fov_mode` baked at Serve (from detected `regime` + AR):**

| Detected | Default | Why |
|---|---|---|
| `fluid`, landscape/best-fit-wide | `expand` (Fill) | Reflows to fill; games 1, 4, 6. Avoids game-6 magnify over-zoom. |
| `fluid`, **portrait** | `magnify` (Keep) | Preserve phone composition; game 5 / T2(i). Flip to Fill = Stream-Siege / T2(ii). |
| `fixed` (intrinsic canvas) | `magnify` (Keep) | The only path that scales a fixed canvas up; game 2. `expand` = native-tiny. |
| `dom`/page (square or tall) | `expand` (Fill) | Square scales up cleanly; tall page = clean vertical scroll; games 3, 7. |
| `url` (linked) | `expand` (forced) | Cross-origin; unchanged `player.ts:199`. |

The **fixed-vs-dom split is load-bearing** and CANNOT key on `GameType` (collapses
both to `'fixed'`; the V2 detector mislabels non-rigid DOM as `'responsive'`). It
MUST key on the editor's internal `regime` (`'fluid'|'fixed'|'dom'`), which today
is **not** surfaced to `PreviewPage` — see code changes.

### Axis 2 — In-page shape → `orientations` + `frame_w/frame_h`

The 3-chip cycle (Auto / Widescreen / Portrait, + Custom behind the reveal) is
**unchanged in vocabulary**. The only change is serve-time auto-resolution,
widened from portrait-only to all detected ARs:

- portrait AR → bake `orientations='portrait'` (existing path, `PreviewPage:776`)
- wide AR (~16:9) → leave `orientations='auto'` (public `detectedAR` ≈ 16:9; no bars)
- **non-standard (square / 4:3 / page-tall)** → bake `orientations='custom'` **AND**
  `frame_w/frame_h = detected w/h`. The only detection-free way to land a
  non-portrait/non-wide `cabAR`: `resolveShapeCycle`'s `custom` stop reads
  `customAR` from `frame_w/frame_h` (`player.ts:135,374`), whereas its `auto` stop
  reads `detectedAR`, which for passthrough is portrait-or-landscape only.

Both axes resolve in the **same `onDetect` pass**, under the **same one-shot guard**
(`!orientResolvedRef.current && !framingTouchedRef.current && prev===['auto']`) so a
creator's explicit choice is never clobbered.

## Editor control & vocabulary

**Display card, `sourceType === 'code'`.** Shape chips stay as-is. The old
"Fullscreen" checkbox + `✨` hint are replaced by a **two-option segmented control
shown for EVERY code game** *(revised 2026-06-23 after owner testing — hiding it for
fixed/dom games lost the creator a control they wanted; canon: never hide a lever
because auto "should" get it right)*:

```
In fullscreen:   [ Fill the screen ]   [ Keep its shape ]
```

It's **intent-mapped** so "Fill the screen" always genuinely fills *for the game
type*: `fillFov = regime==='fixed' ? 'magnify' : 'expand'`, `keepFov` = the other.
The auto-default preselects the type-correct button (`defaultFov`). Hints adapt by
regime (outcome language only — never surface magnify/expand/cabinet):
- **Fill the screen** — fixed: *"Scales your game up to fill the screen."* · fluid/
  page: *"Uses the whole window — your game lays itself out to fit."*
- **Keep its shape** — fixed: *"Shows it at the size you built — centered, not scaled
  up."* · fluid: *"Keeps the exact shape you composed; a wider screen adds space on
  the sides, like a phone game on a desktop."* · dom: *"Scales the whole page up as
  one piece."*

Both labels are honest for every game type; neither inverts.

- **The `✨` smart-suggestion is deleted** — the type-correct auto-default replaced it.
- **Linked (url) games:** a read-only "runs as-is" note; no FOV control (cross-origin
  → always `expand`).
- The `custom` token + `frame_w/frame_h` written for a best-fit auto game is an
  **invisible serve-time detail** — the Auto chip still reads `Auto · Best fit`
  (see Risk 3 for the hydration-leak fix that keeps it invisible).

## Per-corpus behavior (all 7 — public-player end-state)

| # | game | in-page | fullscreen (default) | orientation baked | ✅ |
|---|---|---|---|---|---|
| 1 | responsive-canvas (FLUID) | raw fills box | **Fill** `expand`→`setBox(null)` reflow, no bars | `auto` (wide) | ✅ |
| 2 | fixed-canvas (FIXED 720×540) | raw scale-to-box, no scrollbars | **Keep** `magnify`→`scaledTo(cabAR=4:3)` scales canvas up | **`custom` + 720/540** so `cabAR=4:3` | ✅ |
| 3 | dom-square (DOM ~1:1) | raw fits ~square | **Fill** `expand`→`setBox(null)` scales up, no over-zoom | **T3: `custom` + square w/h** | ✅ |
| 4 | orientation-adaptive (FLUID) | raw fills box | **Fill** `expand`→reflow | `auto` (adapts) | ✅ |
| 5 | portrait-native (FLUID portrait) | raw fills 9:16 | **Keep** (default) `magnify`→pillarbox on wide. Flip to **Fill** = Stream-Siege | `portrait` | ✅ |
| 6 | dpr-coupled (FLUID, dpr) | raw fills box | **Fill** `expand`→`setBox(null)`, dpr untouched; **`scaledTo` cap** guards a manual Keep flip | `auto` (wide) | ✅ |
| 7 | tall-page (DOM tall) | raw scroll-don't-shrink | **Fill** `expand`→clean vertical scroll | **T3: `custom` + tall w/h** | ✅ |

On the public player, games 3 & 7 are `passthrough` and render via `scaledTo(cabAR)`
at `:809` (NOT the editor-only `regime==='dom'` scroll path `:845-876`). With the T3
`custom` bake giving them their true `cabAR`, the in-page frame is the natural shape
and fullscreen `expand` does the rest. The invariants survive via the passthrough
path.

## What gets baked at Serve (detection → stored columns)

`fov_mode` and `orientations` are **ALWAYS written concrete (never NULL)** for a
newly-served code game.

```
# fov_mode
url               → 'expand'   (forced; gameFov short-circuits, never written by us)
regime==='fixed'                       → 'magnify'
regime==='fluid' && isPortraitAR(ar)   → 'magnify'
regime==='fluid'                       → 'expand'
regime==='dom'                         → 'expand'
# …unless the creator touched the Fill/Keep control (fovTouchedRef): their pick wins.

# orientations (+ frame_w/frame_h) — T3 rule, fires only when
# prev===['auto'] && !orientResolvedRef && !framingTouchedRef
isPortraitAR(ar)  → orientations='portrait'
isWideAR(ar)      → orientations='auto'      (leave; resolves ~16:9 on public)
ELSE (square/4:3/page/odd):
    orientations='custom'
    frame_w = round(detected natural width)
    frame_h = round(detected natural height)   # customAR = frame_w/frame_h = true AR
```

`frame_w/frame_h` must be **co-written atomically** with the `custom` token — if they
desync, `customAR` falls back and `clampAspect` returns 16:9 (bars return). Hard
invariant for the Serve write.

## Concrete code changes

> **BUILT** — this section was written pre-implementation; the line numbers below
> may have drifted as the code shipped. Grep the symbol names (`scaledTo`,
> `defaultFov`, `bakeOrientation`, `detectShape`, `fillFov`, `setFullscreen`) rather
> than trusting the `:NNN` citations.

**`src/lib/player.ts`** — no change to `gameFov` / `resolveShapeCycle` / `FovMode` /
`serializeOrientations` / `parseOrientations`. Add editor-only pure helpers:

```ts
// regime: 'fluid'|'fixed'|'dom'; ar: detectedAR
export function defaultFov(regime: Regime, ar: number): FovMode {
  if (regime === 'fixed') return 'magnify'
  if (regime === 'fluid' && isPortraitAR(ar)) return 'magnify'
  return 'expand' // fluid-wide, dom (url handled upstream)
}
export function bakeOrientation(ar: number, w: number, h: number):
  { orientations: string; frame_w?: number; frame_h?: number } {
  if (isPortraitAR(ar)) return { orientations: 'portrait' }
  if (isWideAR(ar))     return { orientations: 'auto' }
  return { orientations: 'custom', frame_w: Math.round(w), frame_h: Math.round(h) }
}
```

**`src/components/GamePlayer.tsx`**

1. **`scaledTo` (`:754-757`) — add the fullscreen-only device-pixel cap (MANDATORY).**
   It's the magnify path for both passthrough (`:809`) and fluid (`:841`); currently
   uncapped. Clamp by `upCap` (`:740`) when `expanded` so in-page raw is untouched:
   ```ts
   const scaledTo = (ar, rw, rh) => {
     const { w } = fitBox(availW, maxH, ar)
     const rawScale = w / rw
     const scale = expanded ? Math.min(rawScale, upCap) : rawScale
     setBox({ w: Math.round(rw*scale), h: Math.round(rh*scale), scale, rw: Math.round(rw), rh: Math.round(rh) })
   }
   ```
   Must compose with (not bypass) the existing `multiplier = min(8, box.scale)`
   transform clamp and the `ZOOM_SUPPORTED`/±25% guards. `expanded`-only ⇒ both raw
   invariants safe.
2. **Surface `regime` through `onDetect`.** Today `onDetect(label, ar, type)` omits
   the internal `regime`. Change to `onDetect(label, ar, type, regime)` and pass the
   live value. Plumb `w/h` for the custom bake (reuse the last `onMeasure(w,h)` at
   `:767`, or pass alongside).

**`src/pages/PreviewPage.tsx`**

- **Replace the old checkbox + `✨`** with the Fill/Keep segmented control, shown for
  **every** code game (intent-mapped: `fillFov = regime==='fixed' ? 'magnify' :
  'expand'`, `keepFov` = the other; the highlighted button = whichever matches
  `fovMode`). Wire it through `setFullscreen(mode)` which sets both `framingTouchedRef`
  and a new `fovTouchedRef` (so the detected default won't clobber a manual pick).
- **`onDetect` (`:768-786`):** generalize the portrait-only resolve to call
  `bakeOrientation(ar, w, h)` for all non-standard auto shapes, under the same
  guard. At the same site, if `!fovTouchedRef.current`, set
  `fovMode = defaultFov(regime, ar)`. Gate the custom bake on a **settled**
  measurement (existing `ready`/`refLock`) — an early w/h must never be frozen (the
  public player can't re-measure).
- **Serve write:** persist `orientations` (via `serializeOrientations`), concrete
  `fov_mode`, and `frame_w/frame_h` for best-fit/custom, through the existing
  `updateGameFraming`/`publishGame` path (`games.ts:169-174`). **Critical:** the
  existing `displayFields()` (`~:318-342`) omits `orientations`/`fov_mode` when
  `!framingTouchedRef` — force the baked columns into the Serve payload on a
  **zero-click default-accept**, else T3 silently fails for exactly the default path.
- **Hydration / round-trip (`:200-237`):** derive Fill/Keep from stored columns
  (`magnify`→Keep, `expand`→Fill); legacy `cabinet`/NULL coerce as today, default the
  control to the regime-correct default. **Suppress the
  `frame_w/frame_h`→`customMode='px'` leak (`:220`)** so an auto-baked best-fit
  `custom` keeps reading `Auto · Best fit` and never opens the Custom reveal or shows
  raw px (distinguish auto-baked custom from creator-custom).

## Migration & back-compat

- **No NEW migration.** Reuses `fov_mode`, `orientations` (comma-text, added by
  **00028**), `frame_w/frame_h`, `intervention_level`, `source_type`.
- `orientations` is **comma-joined TEXT, not a PG array** — write only via
  `serializeOrientations`. `'custom'` is in `ORIENT_PRIORITY`, round-trips; an old
  client drops unknown tokens and falls back to `auto` (graceful).
- Pending hand-applied migrations unchanged by this work: **00028** (orientations
  col — run before deploy), **00034** (cabinet→raw). This model adds nothing.
- **Legacy un-migrated rows:** keep their `fov_mode`; `gameFov` NULL fallthrough +
  load-coercion handle them. A legacy bare-`auto` best-fit row stays
  widescreen-with-bars until the creator re-opens preview and re-Serves (the
  established "no-op until touched" pattern). No SQL backfill required.
- **Optional, NOT required:** a one-line backfill could set `custom` + `frame_w/h`
  from `best_player_size` for non-standard `auto`/NULL rows. Skip to honor
  "minimize migrations."

## Risks & open questions

1. **`regime` plumbing is the keystone.** The fixed-vs-dom split depends on
   surfacing `regime` through `onDetect`; `GameType` alone is insufficient. Gate the
   bake on `ready` so a mis-resolved early regime can't freeze the wrong default. A
   wrong default is recoverable via the read-only summary + one click; never a crash.
2. **The `scaledTo` cap touches every magnify game.** `expanded`-only, so no in-page
   effect, but a previously-served magnify game on a large/low-dpr monitor now stops
   at `3/dpr` — parity with `letterbox`'s existing cap, and the intended game-6 fix.
   Intentional, bounded visual change on already-served magnify rows.
3. **`frame_w/frame_h` is shared** between the T3 best-fit bake and the creator's
   "+ Custom size". A later explicit Custom overwrites the baked AR (fine —
   `framingTouchedRef` keeps them from fighting). The hydration leak (auto-baked
   custom surfacing as px) **must** be suppressed or "Auto · Best fit" becomes a lie.
4. **Two controls write one `orientations` column.** Treat any creator-touched
   multi-token set as "creator owns it" (don't re-bake); round-trip defaults
   gracefully rather than forcing a radio.
5. **Open — forced-shape on an odd game:** a creator who forces Widescreen on a
   square game wants bars; unchanged path. Confirm it still reads as deliberate, not
   a T3 regression.
6. **Open — fullscreen preview affordance.** The editor preview is a small in-page
   box, so a portrait "Keep its shape" creator won't *see* the desktop pillarbox
   before Serve. Consider surfacing the existing "↗ Open in new tab" next to the
   Keep option. Not blocking.

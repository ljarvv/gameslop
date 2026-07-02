# The GAMESLOP Game Player — Vision, UX & How It Works

This is the canonical reference for how games are framed and played on GAMESLOP.
If you're changing anything in `src/components/GamePlayer.tsx`, `src/components/GameFrame.tsx`,
or the measure script in `src/lib/sandbox.ts`, read this first.

---

## Vision

**Paste a game, and it just works — framed as if the player had been built for that
one game.** From someone's first AI-prompted toy to a seasoned dev's polished
multi-orientation release, the creator does nothing but paste their code. The
player does all the work of making it look intentional.

## Mission — the player's one job

Present every uploaded game in its **true, natural shape** — automatically,
deterministically, and beautifully — and give the person playing exactly the
controls that game needs. No more, no less.

## The two promises

- **To creators — zero configuration.** You never choose a resolution, aspect
  ratio, platform, or orientation. Paste, preview, Serve.
- **To players — it always fits.** No black bars, no scrollbars, no resize-jank,
  no setup. And browsing or playing never requires an account (guest-first).

---

## The three shapes

On load, the player briefly studies the game and sorts it into one of three
shapes. There is **no creator input**, and **the same code always lands the same
way**:

1. **Static game** — one fixed render shape (e.g. a 16:9 arcade game).
   → Framed to its exact aspect ratio, scaled to fit. No controls beyond fullscreen.

2. **Responsive game** — redraws itself for its container, including discrete
   landscape/portrait games.
   → Rendered at a **fixed logical size**, captured once at load (locked to the
   in-page frame width, capped at `MAX_LOGICAL_W`) and CSS-scaled to fit. The
   size never moves afterward, so fullscreen, **browser zoom (either direction)**,
   big monitors, and window resizes only **scale the same view** — a game that
   bases its camera on `innerWidth` can neither reveal more of its world (and
   out-score in-page players) by zooming out / going fullscreen, nor get
   handicapped to less by zooming in. This is logical size only; render sharpness
   is untouched (the game still draws its buffer at full `devicePixelRatio`). Opens in
   the shape **baked at Serve** into the `orientations` column (the cabinet cycle —
   Auto / Widescreen / Portrait, + Custom which also writes `frame_w/frame_h`). A
   **visible orientation toggle** cycles the declared shapes when there's more than
   one. Priority: viewer's per-game toggle → the declared `orientations` cycle →
   detected natural shape. (`best_orientation` is **legacy-only** now — Serve writes
   `best_orientation:'any'`; the player reads it only as a fallback for un-migrated
   rows.) Full model: [`framing-fullscreen-model.md`](framing-fullscreen-model.md).

3. **Page game** — HTML/UI wrapped around a (often fixed) canvas.
   → Shown at its natural content width, scaled so the whole page fits with no
   scroll. No orientation toggle (a fixed-layout page doesn't reflow).

---

## User flows

### Creator
Paste code or URL → the live preview frames it correctly instantly → optionally
flag **“Mobile friendly”** (a badge only) → **Serve Slop**. Zero *required* config
is the default and the norm (a lever is always available, never forced). The draft
page's **“Display”** control is **two orthogonal axes**: (1) the **orientation
cycle** — Auto / Widescreen / Portrait, + Custom behind a reveal (a multi-select
*cabinet cycle*, not a single forced lock; 4:3, Square, and "Flexible" were cut);
(2) a per-game **fullscreen lever** — **“Fill the screen” / “Keep its shape”**
(`fov_mode`), shown for every code game.

**Detection runs EDITOR-ONLY.** The two hidden probe iframes (→ fluid/fixed/dom
regime) fire only in the draft editor (the `detectShape` prop); the editor **bakes**
the result into stored columns (`orientations`, `fov_mode`, `frame_w/frame_h`) at
Serve, so the **public player is probe-free** — it reads those columns and renders a
raw game with zero probes. Full model + the Serve-time bake rules:
[`framing-fullscreen-model.md`](framing-fullscreen-model.md); creator-facing help:
[`drafts-and-submission.md`](drafts-and-submission.md).

### Player
Open a game → a brief loading beat (the Slopling) while it sizes itself → the game
reveals **already perfectly framed** → for responsive games, a visible orientation
toggle sits top-right beside fullscreen → play, with no scrolling and no bars.

---

## Guiding principles

- **The system adapts to the game** — the creator never adapts to the system.
- **Deterministic** — identical code, identical presentation, every load.
- **Honor the game's nature** — never impose a shape it didn't ask for.
- **Fit, never crop or scroll** — the whole game, always visible.
- **Controls are discoverable, not hidden.**
- **Guest-first** — never gate play behind a login.

---

## How it works under the hood

The hard part is reading an *arbitrary, untrusted* game's true shape without asking
the creator and without it depending on anything but the code itself.

### Detection: two hidden probes
When a code game loads, `GamePlayer` mounts the game in **two hidden probe
iframes** — a **landscape** one that fills the 16:9 detection box (i.e. the game's
*real desktop width*) and a fixed **portrait** one (360×640) — plus the real
(visible) frame once a verdict is reached. The in-iframe measure script
(`src/lib/sandbox.ts`) reports, per frame:

- **content** size (`cw`/`ch`, with `min-height` neutralized),
- **canvas buffer** size (`cbw`/`cbh`, the intrinsic render resolution),
- **canvas display** size (`cdw`/`cdh`, CSS px on screen),
- viewport (`vw`/`vh`) and a `portrait` flag (does it declare a mobile viewport).

The parent matches each report to a probe by `e.source`, waits for both to settle,
then decides — using the **landscape probe as the source of truth** for shape
(it renders at the real desktop width, so the game uses its desktop layout):

- no real canvas, or content runs well past the canvas
  (`ch > canvasDisplayH × DOM_CONTENT_RATIO`, currently 1.5) → **DOM / page game**;
- the canvas **buffer changes** between landscape and portrait → **responsive (fluid)**;
- the canvas is **identical** in both → **static (fixed)**.

Comparing canvas *display* (CSS px) to content keeps the page-vs-canvas test
independent of `devicePixelRatio`. The portrait probe is used only for the fluid
buffer comparison — NOT for the DOM test, because a narrow probe trips many games'
mobile breakpoints and inflates their chrome relative to the canvas.

### Why this exact design (hard-won)
- **Two static probes, not a live resize.** Resizing the real frame to probe it was
  non-deterministic — it raced the game's own startup and leaked the *stored*
  natural size, so the same code classified differently on different loads.
- **Landscape probe at the REAL desktop width** (fills the box; not a fixed ~720px).
  Games carry their own responsive CSS (e.g. Rogue Pong squishes its canvas to
  `58vh` under `@media (max-width:760px)`). A sub-breakpoint probe measures their
  *mobile* layout — chrome balloons relative to the canvas and a fixed game reads
  as DOM. Probing at the real width measures the layout the player will actually
  see.
- **Synthetic resize nudge that RE-MEASURES (critical).** Many games choose
  orientation/layout *once at startup* from `window.innerWidth/innerHeight`, then
  only re-check on `resize`. In a fixed-size probe their startup can run pre-layout
  (`innerWidth` 0 → wrong guess) and no resize ever fires to correct it. The measure
  script dispatches synthetic `resize` events (~60/250/700/1300 ms after load) **and
  re-measures synchronously right after each** — because a game that changes its
  canvas *buffer* on resize but keeps the canvas display at `100%` doesn't move the
  DOM, so the `ResizeObserver` never fires and the change would otherwise only
  surface on the next timed tick, racing the decision. Without this, a responsive
  game reads as non-responsive.
- **Detection never reads the stored natural size.** Stored size is a first-paint
  hint only; feeding it into detection is what caused the original "same game,
  different result" bug.

### The three-layer model (the canonical mental model)

Every framed game has **three independent properties** the player must control
*separately*. The original blurry-fullscreen bug came from `transform: scale`
quietly entangling all three (it magnified the **frame** but pinned the **density**
low and stretched the result). Splitting them — each with its own lever — is what
makes fullscreen simultaneously **fair**, **fitted**, and **full-resolution at any
page zoom**. When touching the player, always ask: *which layer does this affect?*

| Layer | What it is | Lever (code) | Invariant |
|---|---|---|---|
| **World** | the `innerWidth`/`innerHeight` the game *reads* | iframe **CSS width = `box.rw`** (on both render paths) | **LOCKED** — never grows with the on-screen box (fairness) |
| **Frame** | the on-screen box that fits the space | `recompute()` → `box.w/h`; device-pixel `upCap` | **FITS** — fills, never crops/scrolls; shape locked at load |
| **Density** | physical px per logical px (sharpness) | CSS **`zoom: box.scale`** (primary) / `transform`+dpr-shim (fallback) | **MAXED** — render at the device's real pixels regardless of page zoom |

- **World** is locked to `box.rw`: for `fluid`/forced-preset/`custom`, that's the
  capped in-page frame width (`MAX_LOGICAL_W = 1280`); for `fixed` it's the canvas's
  intrinsic buffer (`nat.w/h`); for `dom` it's the locked content width. Either render
  path keeps the iframe's CSS width = `box.rw`, so `window.innerWidth` = `box.rw` —
  the game can't reveal more world by going fullscreen / zooming.
- **Frame** fills via `recompute()`. The upscale ceiling is a **device-pixel** cap
  (`upCap = expanded ? Math.max(3, 3/dpr) : 3`) so it reaches the *physical* screen
  edges even when the page is zoomed out (which inflates CSS px and drops `dpr`).
  `upCap` governs `fixed` + `dom`; `fluid`/forced/`custom` fill by aspect-fit
  (`scaledTo`, no `upCap` clamp).
- **Density** is maximized by magnifying with CSS `zoom`, which *re-rasterizes* at
  the higher density (sharp), vs `transform: scale` which stretches an
  already-rasterized bitmap (blur). See the DENSITY pitfalls below for the full
  mechanism, the feature-detect, and the fairness guard.

### Pitfalls to never reintroduce (grouped by the layer they defend)

**WORLD — lock the logical viewport; never grow it with the box**
- **Never let a game's viewport grow with the on-screen box.** A fluid/forced game
  renders at a fixed logical size (iframe CSS width = `box.rw`) and is scaled to fit;
  if you hand it the container's real pixels (an iframe at `100%` of a screen-sized
  box), a camera game reveals more world at fullscreen/zoom and out-scores in-page
  players. Base the logical size on the *in-page* width (`availRef`, never the
  fullscreen element).
- **Viewport-meta decoupling does NOT raise resolution — never retry it.** Sizing the
  iframe to the on-screen width + injecting `<meta viewport width=rw>` fails on
  desktop on BOTH axes: desktop browsers ignore iframe viewport-meta `width`
  (mobile-only), and an iframe's visual viewport == its layout viewport, so widening
  it just makes `innerWidth` grow (leaking world) while `devicePixelRatio` stays low
  (not sharper). `__gameslop_lockview` is **inert on desktop** (rewrites
  `device-width` to the `innerWidth` already in effect) — NOT evidence the meta works.

**FRAME — fit & fill; lock the shape; never reshape, never animate width**
- **Never CSS-transition the player box width.** Transitioning the width of a box
  containing an `<iframe>` wedges the layout (it sticks at the old width on an
  orientation toggle). Snap, don't animate.
- **Express the fullscreen upscale cap in DEVICE pixels, not CSS pixels.** Zoom-out
  inflates `innerWidth/Height` and drops `dpr` < 1, so a fixed CSS-px cap (`3`) leaves
  the game pillar/letter-boxed (it needs CSS-scale > 3 to fill the same device px).
  `upCap = expanded ? Math.max(3, 3/dpr) : 3` (only relaxes vs in-page, so zoom-in /
  Retina is untouched). Governs `fixed` + `dom` only.

**DENSITY — maximize resolution; magnify by re-rasterizing**
- **Magnify with CSS `zoom`, not `transform: scale`.** `transform: scale` is a
  compositor transform of an already-rasterized layer — a magnified/layer-promoted
  iframe gets its bitmap *stretched* (blur). CSS `zoom` *relayouts* the subtree at
  the magnified size, so canvas, text, and DOM re-rasterize at higher density (crisp).
  `frameStyle` uses `zoom: box.scale`, which sharpens the canvas **and** its HTML/text
  overlays (e.g. an intro screen) in one mechanism. Observed in Chrome: `zoom` on the
  iframe keeps `innerWidth` fixed (fairness) while raising the framed doc's real
  `devicePixelRatio` by the zoom factor (so a canvas game redraws denser; a `resize`
  nudge via `{__gameslop_dpr}` makes it re-read). **Not spec-guaranteed cross-browser:**
  `zoom`'s propagation into iframes is unspecified (CSSWG #9644), Safari reports
  `devicePixelRatio ≈ 1` under zoom, WebKit changes `innerWidth` under pinch — which is
  why this layer ships with two guards:
- **Two guards keep `zoom` safe (don't remove either).**
  1. *Feature-detect* — `ZOOM_SUPPORTED = CSS.supports('zoom','2')`. Engines that
     ignore `zoom` (e.g. Firefox < 126) would render the game tiny in the fullscreen
     corner, and the innerWidth guard wouldn't catch that (it only watches *drift*).
     So when unsupported, fall back to `transform`.
  2. *Fairness guard* — the measure script's `vw` (= `innerWidth`) is watched; if it
     drifts **outside `0.75×–1.25×` of `box.rw` while magnifying (`box.scale > 1`)**,
     `zoomSafe` flips false (one-way, permanent for the session) and we fall back. The
     ±25% band is generous so a scrollbar can't false-trip it; a true zoom-factor
     innerWidth change is far outside it. (Known limit: at `box.scale ≈ 1` a small
     drift on a bad engine slips through — small magnification, small advantage.)
  Fallback path (`useZoom = zoomSafe && ZOOM_SUPPORTED` is false) = `transform: scale`
  **plus** the `devicePixelRatio` shim in `sandbox.ts`: it shadows
  `window.devicePixelRatio = native × multiplier`, where the parent sends
  `multiplier = Math.min(8, box.scale)` only on the fallback path with `box.scale > 1`
  (else `1`); clamped to `[1,8]` on both sides. This keeps the **canvas** sharp (the
  game redraws a denser buffer) but **DOM/text reads soft** — the documented limit on
  that engine. The shim getter override is cross-browser-honored (any game reading
  `window.devicePixelRatio` at runtime gets the value), but only sharpens canvas, not
  engine-rendered text. `innerWidth` is **never touched** on either path → fairness by
  construction. The measure script reports the post-shim `dpr` so the parent can
  confirm the boost took and that `vw` stayed `rw`.

**Cross-cutting**
- **Keep the two fullscreen zoom-blocks in parity.** Browser zoom is blocked in TWO
  places that must mirror each other: the **in-iframe** block (`sandbox.ts`) covers
  the game surface; the **page-level** block (`GamePlayer`'s `expanded` effect) covers
  the bare `.play-stage` "bars" around a pillar/letter-boxed game. Both cancel the
  SAME set — ctrl/⌘+wheel, the `+`/`-`/`=`/`_`/`0` keys, AND
  `gesturestart`/`gesturechange`/`gestureend` (all three in both, as of the
  parity fix). A widescreen game fills the screen (no bars) so the in-iframe block
  alone hides a page-level gap; a portrait game exposes big bars where any missing
  handler leaks.

**Security**
- **Never put `allow-same-origin` in the game iframe sandbox** alongside
  `allow-scripts` — `assertSafeSandbox` throws to enforce this. Games run as an
  opaque null origin, walled off from gameslop.io.

> **Not done yet — known frontiers.** The three-layer model is solid for desktop,
> `code` (srcdoc) games. Coverage/verification gaps (cross-browser `zoom`, `url`
> external games, mobile/touch pinch, self-`requestFullscreen` escape, `screen.width`/
> `visualViewport` fairness channels, perf at extreme zoom) are tracked in
> [`gameplayer-frontiers.md`](gameplayer-frontiers.md).

### Security note
Games are arbitrary untrusted code in a sandboxed, CSP-restricted iframe. The probe
frames load the same untrusted code under the same sandbox; they only ever post
size measurements back. See `src/lib/sandbox.ts` for the sandbox/CSP contract.

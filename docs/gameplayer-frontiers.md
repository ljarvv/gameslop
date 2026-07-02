# Game Player — Known Frontiers & Verification Matrix

The game player's **three-layer model** (World / Frame / Density — see
[`game-player.md`](game-player.md)) is solid for the **desktop, `code` (srcdoc)**
case: shape detection, shape lock, world lock, fill-the-screen, sharp-at-any-zoom,
and the fullscreen zoom-block all hold there. What's left is **coverage** (url
games, mobile, other browsers) and **verification** of edge cases — not unknown
architecture.

This is the checklist to work through before calling the player "fully solved."
It came out of a multi-agent audit; severities are the auditor's. **Nothing here is
a regression of the confirmed Chrome behaviour** — these are untested paths and
known gaps.

> **Already addressed this session** (so don't re-flag):
> - *Engine that ignores CSS `zoom`* (was critical) → now feature-detected
>   (`ZOOM_SUPPORTED = CSS.supports('zoom','2')`); unsupported engines fall back to
>   `transform` + dpr-shim instead of rendering tiny.
> - *Gesture-block parity* → in-iframe block now binds `gestureend` too (matches the
>   page-level block).

---

## 🔴 Critical — decide/fix before "solved"

| # | Frontier | Why it matters | Status |
|---|---|---|---|
| C1 | **Self-`requestFullscreen` escape.** A game calling its own `element.requestFullscreen()` / `canvas.requestFullscreen()` makes `document.fullscreenElement !== stageRef`, so `isFs` never flips true. | The **entire** stack — world lock, `upCap`, page-level zoom block, framing — is bypassed; the game fills the physical screen at its own unframed size. `GAME_ALLOW` grants `fullscreen`, so any game can reach this. | **Open.** Needs a decision: intercept/deny the game's own fullscreen, or detect `fullscreenElement` inside the iframe and re-assert framing. |
| C2 | **Firefox silently ignoring CSS `zoom`.** | Would render the game tiny in the fullscreen corner; the innerWidth guard only watches *drift*, not whether magnification happened. | **Mitigated** via `CSS.supports('zoom','2')` feature-detect → transform fallback. Still verify current Firefox (≥126 supports `zoom`) actually magnifies + re-rasterizes. |
| C3 | **Timeout-fallback fairness hole.** A `code` game that never settles in 3s defaults to `fixed`, `nat` null → `box` null → the iframe renders at `inset:0; width/height:100%` of the box. | On that backstop path the viewport **grows with the box** (no world lock) — a slow-loading fluid game is rendered *unfairly*. | **Open.** Give the timeout fallback a locked logical size, or never let a no-`nat` frame fill 100%. |

---

## Fairness channels we don't cover (World layer)

The world lock only constrains **`window.innerWidth/Height`**. A game can read its
"world size" from other channels we neither lock nor shim:

| Channel | Risk | Severity |
|---|---|---|
| `screen.width` / `screen.height` / `availWidth` | Physical monitor size, **not** shimmed → a camera game reveals more world on a big monitor / in fullscreen. | High |
| `window.visualViewport` (`width`/`scale`/`offset`) | Changes under CSS `zoom`; a game preferring `visualViewport` over `innerWidth` sees a different (larger) world → fairness + layout break. | High |
| `window.outerWidth/Height` | In a sandboxed iframe usually `0` or `inner`; verify no divide-by-zero / mis-layout and no top-window leak. | Medium |
| `matchMedia('(min-resolution: …dppx)')` | Can flip under the dpr-shim / `zoom`, reflowing a resolution-keyed layout. | Medium |

**Decision needed:** do we shim/lock these too (e.g. override `screen.*` and
`visualViewport` on the framed window), or accept that fairness is "best-effort"
against games that deliberately read them?

---

## Cross-browser

| Item | How to test | Expected / risk | Sev |
|---|---|---|---|
| Safari `zoom` innerWidth behaviour | Safari desktop, fullscreen a fluid game at `box.scale>1`; watch `vw` drift / `zoomSafe`. | Safari reports `devicePixelRatio≈1` under zoom and alters `innerWidth` under pinch → guard should trip → transform+shim fallback *before* an unfair frame shows. | High |
| Firefox `zoom` magnify + re-raster | Firefox ≥126, fullscreen; confirm the iframe content actually magnifies & sharpens (not just font-zoom). | Tie to C2. | High |
| Keyboard zoom (ctrl/⌘ +/−/0) in fullscreen | Each browser, fullscreen, press the keys. | Best-effort (doc'd); some browsers zoom below the page. `upCap` should keep the frame filling even if it leaks. | Medium |
| Browser min/max zoom (Chrome 25–500%) vs `upCap` | Zoom to 25% then 500%, in-page + fullscreen, fluid + fixed. | At 25% `dpr≈0.25` → `upCap≈12`; shim clamps product at 8. No absurd buffers / overflow; pointer mapping holds at 500%. | Medium |

---

## URL games (`source_type='url'`, cross-origin)

| Item | Expected / risk | Sev |
|---|---|---|
| Scripts not injectable | `isCode` false → **no** measure, world lock, dpr-shim, in-iframe zoom block. Only the page-level fullscreen block applies. Fairness is effectively **undefined** for url games. Decide: document as "unframed," or restrict url submissions. | High |
| Frame-bust / top-nav / popups | Sandbox lacks `allow-top-navigation`/`allow-popups`; confirm url games get the **same** sandbox attrs as code games and can't navigate gameslop.io. | High |
| Refuses framing (`X-Frame-Options`/`frame-ancestors`) or http-only | Should degrade gracefully (broken-frame, not a hung Slopling); no mixed-content block under https. | Medium |

---

## Mobile / touch

| Item | Expected / risk | Sev |
|---|---|---|
| OS-level pinch / double-tap zoom | Not reliably cancellable by `preventDefault`, and the **parent page carries no `user-scalable=no`** — mobile pinch can defeat the fairness/fullscreen lock over both game and bars. | High |
| Touch coordinate mapping under zoom/transform | Drags must track the finger 1:1 with no offset in the scaled frames. | High |
| Physical rotation vs the orientation **toggle** | `effectiveOrient` comes from the toggle, not the device; verify a portrait-locked game on a landscape screen still fits (no crop) via the per-orientation `rw` lock. | High |
| iOS fullscreen (no `requestFullscreen` for non-video) | Falls to `pseudoFs`; verify it covers safe-area/URL-bar and has an on-screen exit (no Esc key on iOS). | High |
| HiDPI (2×/3×) × shim clamp of 8 | On a 3× phone, `box.scale>2.67` hits the clamp → may under-sharpen; also watch buffer size. | Medium |
| URL-bar show/hide changing `innerHeight` mid-play | `resize`→`recompute` re-fits; world (`rw`) must stay locked, no jank/crop. | Medium |

---

## Pointer / input

| Item | Risk | Sev |
|---|---|---|
| Coord mapping under CSS `zoom` (primary) | `clientX`/`offsetX` must land where shown; `zoom` + `getBoundingClientRect` has had engine quirks. | High |
| Coord mapping under `transform` (fallback) | A game doing its own `getBoundingClientRect` + scale math may **double-correct** → hit-test offset. | High |
| `requestPointerLock` mouse-look | `movementX/Y` may scale with magnification → aim too fast/slow in fullscreen. | Medium |

---

## Game archetypes

| Item | Expected / risk | Sev |
|---|---|---|
| Ships own `<meta viewport device-width>` | `__gameslop_lockview` rewrites to `width=<innerWidth>` (inert on desktop). Verify on mobile it freezes reflow and doesn't race startup reads. | High |
| Ships `user-scalable=no` / fixed-width viewport | A **non-`device-width`** viewport is never normalized by lockview → may not be pinned at all. | High |
| CSS-stretched fixed canvas (`width=1280 style=100%`) | Must classify FIXED (buffer identical across probes). The documented hard case — confirm after any refactor. | High |
| Multi-canvas (main + minimap) | Measure picks largest-area canvas; verify it's the real surface and the dpr nudge resizes **all** canvases. | Medium |
| WebGL (drawingBuffer, context loss) | Re-read dpr on the nudge without context loss; respect `MAX_TEXTURE_SIZE` at extreme magnification. | Medium |
| Pixel-art (`image-rendering: pixelated`) | The dpr-shim fallback can defeat intended nearest-neighbour look / cause shimmer. | Medium |
| Pure-DOM / no canvas | World fairness N/A; verify the `dom`/`dom-h` lock doesn't clip content that grows after load, and legit inner scrolling still works. | Medium |
| Caches dpr/innerWidth at startup | dpr nudge ignored → soft in fullscreen (graceful no-op). Confirm it at least still **fits**. | Low |
| `min-height:100vh` body | Measure script neutralizes min-height; verify flex/grid-centred games still measure to the canvas, not the viewport. | Medium |

---

## Regimes & detection

| Item | Expected / risk | Sev |
|---|---|---|
| Forced preset overrides | Per-preset `refWidth` lock, toggle hidden; switching presets re-locks (new key), no stale leak. | Medium |
| Custom exact-px (`frame_w/h`) | `clampAspect` bounds degenerate ratios; missing `frame_h`→720; huge widths still fit. | Medium |
| Near-square responsive game | The 12% buffer-change band + AR-flip check must still catch it as fluid (not mis-read fixed, losing the toggle). | Medium |
| `DOM_CONTENT_RATIO` boundary (~1.5×) | A fixed arcade game with a tall score banner could mis-read DOM. | Medium |
| Single-orientation canvas | Canvas only in landscape probe → `fixed`-landscape; verify that's desired vs responsive-with-portrait-fallback. | Low |
| Detection cost: 3 simultaneous instances | 2 probes + real run the same untrusted code 3× (CPU/GPU/network, possible triple autoplay audio). Confirm probes unmount promptly. **Note: detection now runs EDITOR-ONLY (the `detectShape` prop), so this 3× cost applies to the draft editor — the PUBLIC player is probe-free (reads baked columns).** | Medium |

---

## Guard correctness (the `zoomSafe` fairness guard)

| Item | Expected / risk | Sev |
|---|---|---|
| False-positive from scrollbar | ±25% band makes a ~15px scrollbar a non-issue on wide `rw`; verify a **narrow** `rw` where 15px is a bigger fraction still doesn't false-trip. | Medium |
| False-**negative** at small `box.scale` | At `scale≈1.05` a small innerWidth drift (~5%) is below the 25% band → unfair frame slips through on a bad engine. Decide if small-scale unfairness matters. | High |
| One-way / no flapping | `zoomSafe` only flips false (never back) — permanent fallback for the session; confirm a transient false trip is acceptable. | Low |
| Reads `vw` from real frame only | `e.source !== realFrameRef` short-circuits before the guard; no stale probe message can trip it. | Low |

---

## Pseudo-fullscreen

| Item | Expected / risk | Sev |
|---|---|---|
| Zoom block + fairness behave like real FS | `expanded = isFs \|\| pseudoFs`, so the block, `upCap`, and world lock all arm; verify identical behaviour. | Medium |
| Coverage edge-to-edge | Uses `innerWidth/Height`; verify the fixed overlay truly covers (z-index, safe-area) without address-bar crop. | Medium |
| Exit via Esc and button | `body.overflow` restored both ways; no listener leak across cycles. | Low |

---

## Performance

| Item | Risk | Sev |
|---|---|---|
| Buffer allocation at extreme magnification | 1280-wide canvas × dpr 8 = ~10k-px buffer → hundreds of MB / GPU OOM / tab crash. Verify the 8 clamp is low enough; stress-test 4K @ 25% zoom. | High |
| Resize/zoom storm thrash | recompute → box change → `__gameslop_dpr` → in-iframe resize → ResizeObserver → re-measure. `dprKeyRef`/change-guards dedupe; confirm no ping-pong (the nudge fires resize on **every** dpr message). | Medium |

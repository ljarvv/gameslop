# The Slopling Mascot Plan — a Duolingo-style reactive character for GAMESLOP

Canonical plan for turning the Slopling from a static-ish sprite into a *reactive,
emotional, situational* mascot — the "alive" Duolingo feel — without losing the
pixel soul or the lean budget. Read this before building anything mascot-related;
it pairs with [`design-playbook.md`](design-playbook.md) (the mascot is the
playbook's through-line) and the component lives at `src/components/Slopling.tsx`.

Researched + adversarially fact-checked June 2026 (4 parallel research agents + a
verification pass). Where a "common belief" turned out wrong, it's flagged ⚠️.

---

## TL;DR — the decision

**Stay pixel. Prove the value on sprites first. Upgrade to Rive only when it earns
it. Keep the achievement grid static and animate only on unlock.**

The Duolingo magic is **not** the art format — it's *idle life + event-driven
state transitions*. That behavior layer is replicable on our existing pixel
sprite system at **zero cost and perfect pixel fidelity.** Rive is the eventual
destination for richer expression, but it's a deliberate later step, not the
starting point.

### Corrections to the obvious assumptions (verified)
- ⚠️ **Rive is NOT free to ship.** The runtime is MIT/free, but since Oct 2025 the
  **Free editor tier cannot export `.riv` files** — you need at least the **Cadet
  plan ($9/seat/mo billed annually, or $17/mo monthly)** to produce a shippable
  asset. So Rive's real cost floor is ~$9/mo, not $0. (rive.app/pricing)
- ⚠️ **Going smooth-vector would erase the brand.** Lottie and default-Rive are
  vector/anti-aliased — the opposite of our deliberate pixel-art `steps()` crunch.
  Vectorizing the Slopling would fight the [color/brand law](design-playbook.md).
  Don't.
- ⚠️ **Skeletal-on-pixel (Spine/DragonBones) is not the clean win it sounds like.**
  Spine needs the **$379 Professional** tier for meshes + a runtime license at
  integration; DragonBones is effectively **abandoned** (last real release 2015,
  main web fork archived 2020, rebranded to paid "LoongBones"). And bone
  rotation/non-integer scaling **smears pixel art regardless of tool** — pixel
  fidelity trades against fluid deformation everywhere. Also: **Rive itself does
  raster + bones + mesh deform**, so Spine has no unique advantage for us.
- ✅ **Duolingo really does use Rive** (state machines) for interactive characters,
  and **Lottie** for one-shot/reward bits (e.g. the streak animation). Confirmed
  via Duolingo's own engineering blog + Rive's case study.
- ✅ **Rive's React runtime supports React 19 + Vite** (`@rive-app/react-canvas`
  4.x; we're a client SPA so the SSR gotcha doesn't apply).
- ✅ **Rive *can* keep pixels crisp** via its `nearest` (nearest-neighbour) image
  filter — but its whole gravity is smooth vector and there's no proven
  stepped-pixel-feel example. Treat as *prototype-before-committing* (medium
  confidence).

### Tool verdict
| Tool | Role for GAMESLOP |
|---|---|
| **Sprite sheets + CSS/JS choreography** (current system) | **The mascot engine for now.** Idle life + reactions via pose swaps + transform springs. $0, pixel-perfect. |
| **Rive** | The **eventual upgrade** for true blended emotion / cursor-follow gaze. ~$9/mo to author. Use `nearest` filter to keep pixels. |
| **Lottie / dotLottie** | Optional, **one-shot celebrations only** (award reveal, confetti). Timeline-based, weak for continuous reactivity. Probably skip given the pixel brand. |
| **Spine / DragonBones** | **Reject.** Cost/license/abandonment + pixel smear; Rive covers raster-skeletal anyway. |

---

## Where the mascot lives — full site audit

Two kinds of placement. **State screens** are the mascot's natural home — the
"nobody's here / something happened" full-tray moments (many already render an
emoji we can upgrade). **Event moments** are one-shot celebrations. Status: ✅ live
· 🅡 wired, awaiting art (graceful emoji/idle fallback today) · ⬜ opportunity (no
mascot there yet). ★ = the payoff would want Rive-tier blending later.

### A) State screens (every empty/loading/gate/error tray)
| Surface | Currently | Pose | Status |
|---|---|---|---|
| Header wordmark | idle sprite | `idle` | ✅ live |
| Home — feed loading | `loading`→idle fallback, now `bob` | `loading` | ✅ (art upgrades it) |
| Home — empty feed | 🍽️ emoji | `empty` | 🅡 |
| Profile — loading | `loading`→idle (no bob yet) | `loading` | 🅡 (add `bob` for parity) |
| Profile — empty (drafts/served) | text/emoji | `empty` | ⬜ |
| GameDetail — loading | plain "loading game…" text | `loading` | ⬜ (add tray) |
| Preview — loading / opening | plain text | `loading` | ⬜ (add tray) |
| Preview — private / not-owner gate | 🔒 emoji | `locked` | 🅡 |
| Preview — error | ⚠ emoji | `oops` | 🅡 |
| Submit — not signed in | 🔒 emoji | `locked` | 🅡 |
| CreatorGames — no published games | 🥣 emoji | `empty` | 🅡 |
| CreatorLeaderboard — no chefs ranked | 👩‍🍳 emoji | `empty` | 🅡 |
| NotFound (404) | 🫠 emoji | `404` | 🅡 |

### B) Event moments (one-shot reactions)
| Moment | Pose | Fires where | Status |
|---|---|---|---|
| **First serve** (publish a game) | `serve` (triumphant tray) | Serve path (`SubmitGame`→`PreviewPage`) — the creator's peak | ⬜ |
| Achievement unlock | `serve`/cheer + award | unlock event (Phase 3) | ⬜ |
| Login gate ("join the party") | `wave` | `AuthModal` / `onNeedLogin` | ⬜ (optional) |
| Cursor near a persistent mascot | eyes follow cursor | wherever it persistently lives | ★ Rive-tier |

### Leave alone (editorial restraint)
- **Per-card upvote / cursed / favorite** already have bespoke micro-interactions
  (slop fling, hex shudder, star pop). A mascot reaction on top would clutter —
  keep them as-is.
- **Inline badges/labels** (`🔒 Only you`, `⚠ Removed`, `🎮 Player`) are tiny
  icons, not mascot slots. Keep.
- Don't make the mascot omnipresent beyond the wordmark + state trays — over-
  exposure kills the charm.

---

## Phased build

### Phase 0 — reduced-motion + a11y ✅ (already satisfied)
The research flagged this as a bug, but re-reading the code disproved it:
`index.css` already has `@media (prefers-reduced-motion: reduce) { .slopling {
animation: none !important } }`, and an `!important` stylesheet rule overrides the
inline `animation` set in `Slopling.tsx`. So reduced-motion IS honoured, and any
new motion added to `.slopling` is auto-disabled by the same guard. SR treatment
is also already correct (decorative `aria-hidden` by default, opt-in `label`).
Nothing to do here.

### Phase 1 — reactive Slopling on sprites (days, $0, **needs pixel art**)
**Shipped so far (🚧):** motion primitives — `entrance` (spring pop-in) + `bob`
(idle breathe) props on `Slopling`, composed onto the sprite strip without
conflict (`slopling-enter`/`slopling-bob` keyframes, `.slopling--anim` origin at
the feet). Wired into Home's loading tray (`bob`, currently rendering the `idle`
sprite as fallback) and the empty state (`entrance bob`, waiting on
`slopling-empty.png`). **Still to do:** the state layer (event → pose + one-shot
reaction) and reaction keyframes (hop/recoil/jiggle), wired into first-serve /
error / login — gated on the new pose strips below.
Prove a reactive mascot actually delights on GAMESLOP before spending on Rive.
- Build a small **state layer** — a `useReducer`/tiny state machine (no XState
  needed) mapping app events → `pose` + a one-shot body reaction. Wrap `Slopling`
  in a `SloplingMascot` that takes a `state`/`react()` interface designed to be
  swap-compatible with a future Rive input map (so Phase 2 is cheap).
- Add a **transform/choreography layer** with hand-rolled CSS (no dep, or a tiny
  spring): squash/stretch (`transform: scale()` + bottom `transform-origin`,
  spring timing), hop on success, recoil on error, jiggle on award. Keep
  `image-rendering: pixelated` + `steps()` so it stays crisp and hard-cut.
- Wire into the **high-value moments first**: first-serve celebration, empty/
  loading (already), upvote/cursed/favorite reactions, error.
- **Asset ask** (see checklist) — author/commission the new pixel pose strips.

### Phase 2 — Rive rig, only if Phase 1 earns it (1–3 wks; ~$9/mo + art)
When you want blended emotion / cursor-follow gaze / one fluid file instead of
many strips:
- Commission or DIY a single **`Slopling.riv`** with one state machine. Mirror
  Duolingo: separate head/body artboards, a small clip set combined
  combinatorially, **keep the file < 1 MB**. Use the `nearest` image filter to
  preserve pixels (prototype first — medium confidence it reads right).
- Integration: lazy-load `@rive-app/react-canvas` via **dynamic import** (keep the
  ~200 KB JS + ~78–200 KB WASM out of the initial bundle — guest-first perf),
  preload WASM once, init below-the-fold instances via `IntersectionObserver`,
  pause off-screen, and **fall back to the sprite/static frame under
  reduced-motion**. Isolate `useRive` in its own wrapper to avoid remount-restart
  bugs.
- Keep the sprite system as the lightweight default so browsing never pays the
  WASM cost until the mascot is actually shown.

### Phase 3 — achievement awards (static grid, animate on unlock)
- **Resting badge grid is always STATIC** (SVG/PNG). Never instantiate a live
  animation runtime per cell — N looping instances = jank + battery + cognitive
  overload (NN/g).
- **Animate only the one-shot unlock** (a brief celebration — beats change
  blindness, makes the reward feel like a reward) and optionally a hover/focus
  reaction on a *single* badge. Sprite/CSS burst now; the same `Slopling.riv` can
  play a `trig_awardUnlock` later.

---

## The art ↔ code contract (Rive input map, Phase 2)

The deliverable to a Rive animator (or your DIY target). This *is* the engineer's
API — naming conventions per Rive's guide:
- **Booleans** (persistent states): `isLoading`, `isEmpty`, `isHovered`.
- **Triggers** (one-shots): `trigCheer`, `trigCurse`, `trigFavorite`, `trigServe`,
  `trigError`, `trigAwardUnlock`.
- **Numbers** (blend states): `numGaze` X/Y (cursor follow), `numExcite` (idle↔hyped).
- **States** (PascalCase): `Idle`, `Loading`, `Empty`, `Cheer`, `Cursed`, `Serve`,
  `Error`, `Proud`. Use an "Any State" node for interrupt reactions.
- Deliverables: one versioned `Slopling_vN.riv` + an input-map doc + **editable
  source handover** (contract requirement so you can add states without re-hiring).
- Perf budget to request: < 5,000 vertices for the character, minimize distinct
  shapes (draw calls), cull invisible layers.

---

## Asset checklist (pixel pose strips)

### Exact specs (must match the existing `slopling-idle@4.png`)
- **Frame canvas: 128 × 128 px, square, identical for every file.** (idle is a
  512×128 strip = 4 frames of 128×128.)
- **Strip layout:** horizontal, left→right. File width = `frames × 128`, height
  `128`. A 5-frame strip = 640×128.
- **Transparent PNG (alpha).** No baked background, no drop shadow.
- **Same baseline / registration in every file** — Slopling centred on the same
  invisible floor line, headroom up top for the aura. This is what lets poses
  swap without him jumping around. (Per `src/assets/slopling/README.md`.)
- **Clean pixel grid** — we upscale with `image-rendering: pixelated`, so soft /
  gradient / anti-aliased edges look muddy. Hard pixels only.
- **Palette:** the Slopling's own colours; green `#bcd23b` for "alive" accents,
  cursed-purple `#a855f7` only for the cursed pose.
- **Naming:** `slopling-<pose>.png` (1 frame) or `slopling-<pose>@<N>.png` (strip).
  Drop into `src/assets/slopling/` → auto-registers, no code change.

### The lean core set (6 new poses covers the whole site)
| File | Frames | What he's doing | Used on |
|---|---|---|---|
| `slopling-idle@4` ✅ | 4 | gentle bubble/breathe (HAVE) | header, loading fallback |
| `slopling-loading@4` | 3–6 | stirring/bubbling the pot, busy | all loading trays |
| `slopling-empty` | 1–4 | shrug / looking round an empty counter | all "nothing here yet" states |
| `slopling-404` | 1–3 | melted puddle, one eye peeking up | NotFound |
| `slopling-locked` | 1–3 | peeking from behind a barrier / holding a key | Submit + private-draft gates (🔒) |
| `slopling-oops` | 1–4 | flustered, spilled tray / sweatdrop | Preview error + removed (⚠) |
| `slopling-serve@6` | 4–8 | triumphant — presents a tray / jump-cheer | **first-serve celebration** (the peak) |
| `slopling-wave` (optional) | 2–4 | friendly "come on in" wave | login modal invite |

Expressiveness scales with pose count — that's the real budget (pixel-art time,
not dev time). Single-frame versions work; add frames later for more life.

### How to produce the art — Claude can't generate raster sprites
I (Claude) can write all the code and wire poses in instantly, but I **cannot
produce PNG pixel art** in this environment, and AI image generators are the wrong
tool here: they drift the character between generations and fumble transparency,
the pixel grid, and exact frame registration — the three things that matter most.

**Recommended path — derive every pose from the existing idle** so the Slopling
stays identical and registered:
1. Open `slopling-idle@4.png` in a pixel editor — **Aseprite** (standard, paid) or
   **Piskel** (free, web) or **Libresca/GraphicsGale**.
2. Use one idle frame as the base layer; edit limbs/face/props per the brief above,
   keeping the body on the same baseline.
3. Export each pose as a 128-px strip per the specs.

So: **you (or a commissioned pixel artist) hand me the finished transparent strips
— not inspiration art.** If all you have is rough concept art, an artist or you
clean it into registered strips first. A mascot pose set is inexpensive to
commission (Fiverr/itch pixel artists) if you'd rather not draw. The moment a file
lands in the folder, it's live.

---

## Accessibility & performance (non-negotiable)
- **`prefers-reduced-motion`**: pause/swap to a static frame (Phase 0 fixes this).
  For any long, continuous, prominent idle loop, also offer a pause/hide control
  (WCAG 2.2.2) — or keep the loop genuinely brief/subtle.
- **Decorative by default** (`aria-hidden`); only `role="img"` + `aria-label` when
  the mascot conveys info not in text.
- **Lazy-load** any heavy runtime; never per-cell live instances; pause off-screen.
- CSS transform/opacity animations are free (0 KB, GPU) — keep them the default for
  simple motion.

---

## Cost summary
- **Phase 0 + 1:** $0 (just pixel-art time for new pose strips).
- **Phase 2 (if pursued):** ~$9/mo Rive editor seat (annual) while authoring +
  a one-time rig: **$0 DIY** (learning curve) or **~$150–$500 freelance**
  (budget the upper end for a genuinely reactive multi-state rig; require source
  handover).
- **Phase 3:** $0 (static badges + one-shot sprite/CSS bursts).

---

## Open decisions for Luke
1. **Placement** — where is the Slopling persistently present? (Header only? Plus
   empty/loading/error? Per-game-card is discouraged — perf.) Drives instance count.
2. **Art budget** — how many pixel pose strips can we get? Expressiveness scales
   with it.
3. **Upgrade trigger** — what makes Phase 2 worth it: cursor-follow gaze? blended
   emotion? too many strip files to manage? Define it so Rive is a decision, not a
   default.
4. **Achievement awards** — one-shot celebration only (recommended), or also a
   persistent "shiny" resting state (discouraged — per-badge cost)?

### Key sources
rive.app/pricing · blog.duolingo.com/world-character-visemes · rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life · github.com/rive-app/rive-react · lottiefiles.com/dotlottie · esotericsoftware.com/spine-purchase · nngroup.com/articles/animation-purpose-ux

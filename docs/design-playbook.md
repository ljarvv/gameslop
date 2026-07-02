# The GAMESLOP Design Playbook — Vision, Motion & the Dopamine Map

This is the canonical reference for the *feel* of GAMESLOP: how surfaces are
highlighted, how motion behaves, and the small delightful moments that make the
site addictive. If you're touching card hovers, transitions, the feed, reactions,
the leaderboard, the profile, the submission flow, or anything in `src/index.css`
that animates — **read this first.** It governs taste; the component docs
([`game-player.md`](game-player.md), [`drafts-and-submission.md`](drafts-and-submission.md))
govern mechanics.

Status legend used below: ✅ shipped · 🚧 in progress · ⬜ planned.

---

## North star

> **The best designers don't make GAMESLOP look like Linear. They apply Linear's
> discipline to GAMESLOP's character.**

GAMESLOP is a dim, grimy arcade-canteen — tongue-in-cheek, alive, characterful.
That identity is the asset. The job is **not** to sand it into monochrome SaaS
minimalism; it's to make every bit of character *intentional and earned* rather
than ambient. Restraint here means **editing**, not blandness.

The platform is **social** (vote, curse, favorite, comment, leaderboards,
creators) and about **AI-made games**. So delight has two jobs: make the surface
feel premium, *and* feed the social loops — recognition, status, identity,
belonging — that bring people back.

---

## The one governing principle

**Motion is a consequence of intent or change — never decoration.**
Of every effect, ask: *"what did the user just do, or what just changed?"* If
there's no answer, cut it.

- Count pops *because it changed.* ✅
- Upvote flings green slop *because you upvoted.* ✅
- A sheen sweeps *because you moved your mouse near it.* ❌ → cut.

Corollary — **earned, occasional delight.** Dopamine works because it's rare. One
focal delight per moment; calm everywhere else. If everything sparkles, nothing
does.

---

## Color governance (the law)

Decided 2026-06-16; do not relitigate without an explicit brand decision.

- **Green (`--slop` #bcd23b)** = the dominant signature **and** the universal
  "action / alive / interactive" language: wordmark, primary CTAs, hover/active/
  focus, upvote/beloved, success.
- **Purple (`--cursed` #a855f7)** = a strong **secondary** that fully owns the
  "cursed" domain + ambient atmosphere: the ☠ reaction, the Most Cursed board,
  cursed trophies, the breathing background haze. Rich within its domain, **not**
  co-equal with green.
- **Never:** purple as a generic clickable/CTA color, or green/purple competing at
  equal weight (they're near-complementary and vibrate at 50/50).
- Support colors: `--vermilion` #f0512e = downvote; gold `#e3b341` (literal, *not*
  a token) = favorite/save; `--silver` = medals/secondary.

Rule of thumb when styling anything new: **default to green for interactive;
reach for purple only when the thing is genuinely *cursed* or is pure atmosphere.**

---

## Card surface — the glass bevel (house style)

Cards read as **thick raised glass tiles lit from the top-right**, not flat
rectangles. This is the standard for every card surface (feed cards, the
leaderboard's throne/contender hero rows, management tiles, stat boxes, the
profile name banner, the trophy case — *not* the calm flat `.lb-row--ledger`
rows of the field, which stay a minimal ledger).

- Implemented as a shared **`::after` overlay** on the card (grouped selector in
  `index.css`: `.feed-card, .game-card, .profile-header, .stats-band,
  .trophy-case` …), `pointer-events:
  none`, `z-index: 4`, `border-radius: inherit` (follows each card's own corner).
  The leaderboard's hero rows (`.lb-row--throne` / `.lb-row--contender`) carry
  their **own** tuned bevel — a shorter, wider variant with thinner specular
  bands — authored separately so it reads right on a short, wide bar.
  Drawing it on an overlay above content is what lets the lit edge run unbroken
  *over the thumbnail* so the whole card is one glass object.
- **Lighting is directional, top-right:** near-white specular highlights on the
  **top + right** edges, shadow on the **bottom + left**. Each edge is two layers
  — a crisp 1px specular line + a soft ~6px band falling off inward — which is
  what makes it read as *thick* glass. `:hover` brightens it on interactive cards.
- **The card face stays flat** (`var(--card)`) — a diagonal surface gradient was
  tried and rejected (read as a smear, not glass). The glass lives in the *edge*.
- Host needs `position: relative` (+ rounded corners). Tune all of it in the one
  `::after` rule.

---

## Motion vocabulary (decided defaults)

Consistency is what makes motion read as "designed." Use these, don't reinvent
per-component.

- **House spring (pops, reactions, playful overshoot):**
  `cubic-bezier(0.34, 1.56, 0.64, 1)` — back-out, already used on reaction hops.
- **Lift / surface ease (cards rising, calm reveals):**
  `cubic-bezier(0.2, 0.7, 0.2, 1)` — already used on card hover transform.
- **Durations:** micro-feedback 120–180ms · hover/lift 200–240ms · celebratory
  flourishes 340–540ms · ambient loops 3–12s.
- **Optimism is non-negotiable.** Every action confirms locally in <100ms (see the
  optimistic vote/cursed/favorite handlers in `Home.tsx` / `CreatorGames.tsx`).
  Never put a spinner between intent and feedback.
- **`prefers-reduced-motion`** is first-class. Every animation must have a reduced
  fallback (keep the state change, drop the movement). Existing guards live at the
  bottom of each animation block in `index.css` — follow that pattern.

---

## What's already shipped — the "cursed energy" set ✅

Purple atmosphere, under the governance above. Don't redo these; tune if asked.

- **Ambient floor haze** — `body::before` + `@keyframes cursed-breathe` (11s).
  Purple pooled at the floor/corners, breathing; `z-index:-1` so it only bleeds
  through the gaps/gutters of the layout ("energy in the cracks"). `index.css`
  near the `body` rule.
- **Cursed reaction burst** — `.curse-aura` + `@keyframes curse-aura` (540ms),
  fired on cast via a keyed remount in `Reactions.tsx` (`CursedButton`). Skull
  lifted to `z-index:1` over the aura.
- **The #1 throne always breathes** — every board gives #1 the SAME two-part
  treatment, just recoloured: (1) an ambient **pool** behind the top of the board
  (`.lb-page--{top,playtime}::before` gold / `.lb-page--cursed::before` purple) so
  #1 reads as alive, and (2) a slow **throb** on the throne's box-shadow
  (`@keyframes lb-throne-throb` gold / `cursed-throb` purple). All three are
  **board-scoped** at specificity (0,2,0) (`.lb-page--top .lb-row--throne`, etc.)
  so the cascade can't flatten them. NOTE: the pool is what makes it visible — the
  throb alone is too low-contrast (gold on the warm-dark bg) to notice, which is
  why an earlier throb-only gold attempt "didn't show." `index.css` ~the "gold
  boards" + "Most Cursed board" sections. (Reduced-motion disables the throbs.)
- **Card hover glow** — green core (`--slop` 45%, 22px blur) + purple halo
  (`--cursed` 48%, 38px blur) on `.feed-card:hover` and `.game-card:hover`.

---

## The hero move: kill the sheen, make cabinets "power on"

**Problem:** a feed of *live, animating* game previews is visually noisy — a dozen
games moving at once, none winning the eye. The light-sweep sheen
(`.feed-card::after` / `.game-card::after`) makes it worse: a second animation
that fires on hover regardless of meaning. It's the one dated, ambient effect.

**The replacement (content-forward, on-brand, meaningful):**

- **At rest** — previews sit slightly dimmed + desaturated ("screens in
  standby"); the grid goes calm and scannable. *This solves a real UX problem, not
  just aesthetics.*
- **On hover/focus** — the targeted card springs up and its preview **brightens
  and saturates to full** — the arcade cabinet lighting up as you approach — with
  the green-core/purple-halo glow and the "▶ Play" affordance.

**Build notes** ⬜
- Remove `.feed-card::after` + `.feed-card:hover::after` and the `.game-card`
  equivalents (the skewX light-sweep).
- Power-on lives on the preview media. Proposed defaults (tune live):
  rest `filter: brightness(0.72) saturate(0.9)`; hover/focus `brightness(1)
  saturate(1.05)`; transition `~220ms` on the lift ease. Target `.feed-card__frame`
  / `.feed-card__holder` inside `.feed-card__preview` (overflow already hidden).
- Keep the existing `.feed-card__play-hint` reveal; consider reframing it as a
  power/insert-coin affordance.
- Honor reduced-motion: drop the brightness transition, keep full brightness.

---

## The two-tier card system

The congruence fix: highlight a card by *what it's for*, not one global hover.

### Discovery tier — expressive
- **Components:** `FeedCard` (`.feed-card`), the leaderboard's hero rows
  (`.lb-row--throne` / `.lb-row--contender`).
- **Where:** Home feed, profile "Served slop" (`CreatorGames`), the Creators
  board's top of the ledger.
- **Hover:** spring lift + power-on preview + green-core/purple-halo glow + border
  brighten + play-hint. This is where the brand sings. (The hero rows take a
  restrained slice of this: cover brighten + "▶ Play their best" pill + border→slop.)

### Management tier — calm
- **Component:** `GameCard` (`.game-card`).
- **Where:** profile **Drafts / Unlisted / Removed** (owner-only; `ProfilePage`).
- **Hover:** gentle lift + border brighten + a **status-tinted** soft shadow.
  **No colored halo, no power-on, no sheen.** The hover should teach the card's
  *state*, not pretend it's a feed item.
- **Status accents:** draft = neutral grey · unlisted = a cool/link tone ·
  removed = warning amber. (Badges already exist: `.game-card__status`,
  `.is-draft`; sections use `.section-badge--private/--removed`.)

### Thumbnails for management tiles ⬜
- **Unlisted → yes.** These are finished, playable games hidden from feeds; a
  powered-on preview aids recognition when you return to share/republish. Give
  `GameCard` an **optional thumbnail slot** (a small `GamePreview`) — keep the
  calm management hover and management actions; **no public reaction bar** on your
  own private items.
- **Drafts → optional, with a graceful fallback.** A live preview of an unfinished
  game can render blank/broken — must degrade to a clean "in progress — no preview
  yet" placeholder. "Continue preview →" stays the star.
- **Removed → no.** They exist to be deleted; keep quiet and text-only.
- **Architecture:** do **not** swap `GameCard`→`FeedCard` (FeedCard drags votes/
  cursed/favorite/device-badge that don't belong on private items). One component,
  two densities, via an optional thumbnail prop.

### Leaderboard — one continuous ledger (1→N), three tiers
The old floating 3-card podium is **gone** (it read as an orphan band above the
list and duplicated every stat in two shapes). The Creators board is now a single
`<ol className="lb-board">` whose rows branch by rank: **throne** (#1 — gold
crown-disc, big cover, huge metric, gold ring), **contender** (#2/#3 —
silver/bronze, smaller cover), then the calm flat **`.lb-row--ledger`** field
(#4+, no bevel, no cover, a curated 2-stat strip + a bare metric). Ceremony is
earned by *weight + accent + a cover inside the list*, never by escaping into a
separate object; rank reads top-down in true order. A sparse early board (≤3
chefs) renders all rows at contender weight with no throne. The "you" marker is
one green language — a slop left-rail + green name (no tint/pill/outline) on your
in-list row, plus a **sticky you-dock** (`.lb-you-dock`) that floats your line at
the bottom of the viewport *only while your real row is off-screen* (an
IntersectionObserver on `#lb-you` mounts/unmounts it, so it leaves the tab order
when the row is visible). The whole dock is the jump button → smooth-scroll +
a one-shot rail **flash** (`.lb-flash`, replacing the old `.lb-pulse` ring) +
focus. The dock also shows a client-side **rank delta** ("▲2 since you last
looked", localStorage keyed by board+time — a ships-today fallback for the
missing server rank-history), and the throne plays a one-shot **crowning**
flourish on first-ever view (`gameslop:lb-throne-seen`). Guests get none of it.
Still open: a sort/filter FLIP re-rank animation (a spike — it races the
scroll-restore effect; needs no-remount first).

---

## Card action zone — "The Seam" ✅ (feed cards)

Decided 2026-06-27. The `FeedCard` reaction zone (vote / cursed / favorite) read as
"just floating there." Fixed **without re-boxing** — the card now reads as three
stacked panes: **screen / facts / verdict**.

- **The deck is a SIBLING of `.feed-card__body`** (not inside it), so its top
  hairline — the **seam** — runs full-bleed edge-to-edge like the preview's
  `border-bottom`. `body{flex:1}` pins the deck to the foot, and the deck has a
  **locked min-height (~46px, set by the buttons' own `min-height`)** so a grid
  shows a flat, uniform run of decks (the premium repetition cue) regardless of
  score width.
- **No recess, no box, no tabs.** A sunken/milled deck was rejected: `--bg` vs
  `--card` is only ~6 luma apart and the purple floor-haze pools exactly here, so
  "darker = sunken" degrades into "the card looks dirty" on a mid-brightness panel.
  The seam — a hairline a touch **softer** than the preview border so the lit
  screen stays the primary division — carries 100% of the "controls start here"
  signal.
- **Tabs / segmented controls were explicitly rejected.** They reverse the shipped
  de-box decision and force green/purple/vermilion/gold into adjacent containers
  where they vibrate (Color governance), and read busy across a feed (Calm-feeds).
  The bare de-boxed glyphs + their shipped flourishes are **untouched**.
- **Grouping = negative space + ONE soft divider.** `.react-divider` (a
  center-bright gradient hairline, shared with the game-detail `.action-bar`) fences
  the **vote pair** from the **curse**. In the feed deck its 11px side margins
  double as a **non-tappable dead-zone** so a mistap can't mis-cast a curse (a
  costly, login-gated negative). The **favorite** (private save) is set apart on
  the right by space alone — no second divider.
- **Stats promoted** to the last body line so the seam splits passive info (read)
  from active controls (do); the **device-friendly chip** moved up beside the
  creator (`.feed-card__byline`) so the facts line is pure reception numbers.
- **Touch targets ≥44px**, scoped to `.feed-card__deck` so the shared reaction
  components stay compact on the game-detail action bar (which now echoes the same
  `.react-divider`).
- **House divider tokens (site-wide — one source of truth).** The soft divider
  and the seam are tokens in `:root`: **`--divider-soft`** (a 1px center-bright
  hairline that dissolves at its caps — apply as a `background` on a 1px element/
  pseudo, e.g. `.react-divider`, `.stat-cell::before`) and **`--seam-line`** (a
  horizontal hairline a touch softer than `--border`, paired with an
  `inset 0 1px 0 rgba(255,255,255,.05)` specular cap on the element carrying the
  `border-top`, e.g. `.feed-card__deck`, `.stats-row2`). The profile **stats band**
  was unified onto these (it previously used a flatter `color-mix(--border …)`
  line + a hard `--border` row rule). **Any new divider references these tokens —
  never a fresh one-off.**
- Files: `FeedCard.tsx`, `GameDetail.tsx`, and `--divider-soft` / `--seam-line`
  (`:root`) + `.feed-card__deck` / `.react-divider` / `.feed-card__byline` /
  `.stat-cell` / `.stats-row2` in `index.css`.

---

## The dopamine map — small hits across the social flow

Tagged ⚡ quick-win / 🎯 ambitious. Each: what · why · where · status.

1. ⚡ **Kill sheen + power-on previews + tier hovers.** *Why:* the visible 80% of
   "instant modern." *Where:* `index.css`, `FeedCard`, `GameCard`. ✅ shipped —
   sheen removed (`.feed-card`/`.game-card` `::after` gone); **power-on**
   (`.feed-card__holder` dimmed `brightness(0.78) saturate(0.92)` in standby →
   `1.03/1.06` on hover/focus-within, reduced-motion guarded); **hover tiering**
   (`.game-card:hover` is now a calm neutral lift + soft border-brighten, NO
   green/purple glow, no scale — distinct from the expressive `.feed-card`).
   *Optional later:* status-tint the management hover (draft/unlisted/removed) —
   skipped for now because the existing badge palette is itself inconsistent.
2. ⚡ **Soft "bloom" entrance, revealed on scroll** — elements grow + fade up as
   they scroll into view (the user loves this). *Why:* the page assembles itself;
   improves *perceived* speed; off-screen cards don't animate unseen and their
   lazy thumbnails arrive *with* the bloom (no scroll "zap"). *Where:* reusable
   **`.bloom-seq`** (staggered grids/lists) and **`.bloom-in`** (single blocks)
   sit `opacity:0` until **`useBloomReveal`** (`src/lib/useBloomReveal.ts`, one
   global IntersectionObserver + MutationObserver, called in `App`) adds
   `.is-revealed`; in-view-at-load elements reveal on a **shared timeline anchored at the
   first reveal**, each an even ordinal step (`STEP_MS`, ~42ms) after the previous
   in document order — so the page blooms top-down with a *uniform* rhythm
   regardless of item size/density or which async fetch rendered it (e.g. profile:
   banner → each stat box → trophy → each game card, evenly paced). Nothing is ever
   stuck hidden (rect-checked); `backwards` fill so hover still works;
   reduced-motion shows all immediately. Applied to the
   feed, leaderboard (podium + rows), and profile (banner, stat boxes, trophy
   case, game sections). Thumbnails also fade in on `load` (`.gp-frame`, 575ms).
   Stat boxes gained lit-panel depth. ✅ shipped.
3. ⚡ **Find-yourself: the sticky you-dock + rail flash** on the leaderboard.
   *Why:* the viewer needs a persistent, low-clutter way to see and reach their
   own rank without the old four-overlapping-signals mess. *Where:*
   `CreatorLeaderboard` `YouDock` (IntersectionObserver on `#lb-you`, mounts only
   while your row is off-screen) → `jumpToYou()` smooth-scrolls + adds `.lb-flash`
   to brighten your left-rail once + lands focus on the row; carries a client-side
   rank delta. *Supersedes* the old one-shot `.lb-pulse` ring (removed). ✅ shipped.
4. 🎯 **Serve = a launch, not a form submit.** The slopling presents the tray; a
   brief fanfare; an instant shareable card. First-serve especially. *Why:* the
   creator's biggest dopamine moment. *Where:* `SubmitGame` → `PreviewPage` Serve
   path; reuse `Slopling` poses. ⬜
5. 🎯 **Recognition return-moments** — "3 people cursed your game 💜 this week,"
   surfaced warmly on return; status deltas on the leaderboard ("↑2 this week").
   *Why:* the retention engine of any social app — creators come back for the
   reaction loop. *Where:* needs a "since last visit" signal (data + a surface;
   likely profile/header). ⬜
6. 🎯 **Login gate as "join the party," not a toll.** Guests browse/play free
   (hard rule); when they go to vote, the slopling *invites* them in. *Why:* this
   is the guest→member conversion point — make it a delight. *Where:* `AuthModal`
   + the `onNeedLogin` trigger points. ⬜
7. 🎯 **Profile as your arcade locker** — favorites = your shelf, trophy case lit,
   playtime a badge of honor. *Why:* identity/collection dopamine. *Where:*
   `ProfilePage`, `FavoriteGames`, trophy case. ⬜
8. 🎯 **Milestone celebrations** — a vote threshold crossed, a round-number
   favorite count → a brief, *rare* confetti-of-slop. *Why:* rare = stays special.
   *Where:* reaction handlers + a celebratory layer. ⬜
9. 🎯 **Opt-in arcade sound** — muted by default; a wet "blip" on upvote, a cursed
   whisper. *Why:* thematically perfect for a canteen-arcade; few dare it. *Where:*
   a global sound util gated behind a user toggle. **Never autoplay audio.** ⬜

**The mascot is the through-line.** A `Slopling` that *emotes by context* (loading,
empty, first-serve, error, milestone) is the warmth/retention lever (the
Duolingo-owl effect). Give it moods tied to moments, not just static poses. Full
build plan (sprites-now → Rive-when-validated, the situation→state map, costs,
asset checklist): [`slopling-mascot-plan.md`](slopling-mascot-plan.md).

---

## What NOT to do

- No neon, no pure-black-and-neon, no cream+serif startup look (existing
  guardrails — keep them).
- Don't animate everything; don't make the management grid sparkle.
- Don't let purple leak into green's action language (the color law).
- Don't sand off the grime chasing "clean." Clean ≠ generic. Keep the texture, the
  wordmark tilt, the film grain, the slopling, the canteen mood.
- Don't break guest-first: browsing/playing never require an account; only
  vote/react/favorite/comment/submit/edit gate.

---

## Build roadmap

**Phase 1 — the visible masterpiece (CSS + tiny component edits, no schema):**
items 1, 2, 3 above + the two-tier hover split. Low risk, immediate feel.

**Phase 2 — the social dopamine engine:** items 4–7 (Serve-as-launch, recognition
return-moments, join-the-party gate, arcade-locker profile). Some need data/
signals; higher effort, higher retention payoff.

**Phase 3 — flourish:** items 8–9 (milestones, opt-in sound) + management-tile
thumbnails. Pure delight; do last.

When you implement a row, flip its marker to ✅ here and note any tuned values so
the next session inherits the decisions.

# GAMESLOP — Project Overview (the bible)

The single entry point for understanding GAMESLOP. Read this first in any fresh
session, then the deep-dive docs it points to. Keep it current as the project
evolves. (`CLAUDE.md` holds the always-loaded directives; this file is the full
picture.)

---

## 1. What it is

A platform where people post small **AI/LLM-made browser games** ("slop"); others
discover, play, vote, react, and comment. The name is a tongue-in-cheek GameStop
pun. **The app both hosts games pasted from anywhere AND makes them in GameSlop
Studio** (the BYOK AI game-maker at `/studio`) — and *frames* whatever it gets so
it looks intentional. (The original "the app never generates games" rule was
retired 2026-06-30 when Studio was greenlit.)

## 2. Vision & ethos

- **Guest-first.** Browsing and playing NEVER require an account. Login gates
  ONLY: vote, react, comment, submit a game. **No signup walls, ever.**
- **Paste a game, it just works.** The player auto-frames any upload beautifully
  with zero *required* configuration — creators always get an override lever, but
  are never forced to touch it.
- **Self-aware "slop" brand.** Grimy, dim cafeteria/arcade tone — funny, not
  corporate. Avoid the cream+serif startup look and the pure-black+neon look.
- **Small dopamine hits throughout.** A modern, delightful social-AI experience —
  celebrations, reveals, tactile motion — without dark patterns (no FOMO timers,
  no streak-guilt, no signup nags).

## 3. Prime directives (hard rules)

- **Guest-first** (above) — never gate browse/play.
- **Make and host, neutrally.** Games are made in **GameSlop Studio** (BYOK AI
  game-maker) or pasted from anywhere; the feed ranks them identically regardless
  of origin, and paste-from-anywhere stays a first-class, equal path. Studio is one
  on-ramp among several, never a ranking advantage. (Retired the old "never
  generate games" rule 2026-06-30 with Studio — see `gameslop-studio-plan` memory.)
- **Color governance** — green is dominant/action; purple is a secondary cursed
  accent only; never 50/50. (Details in §5 and the `gameslop-color-governance`
  memory.)
- **Design system** — dim grimy arcade; expressive in brand moments (header,
  buttons, badges), calm/scannable in feeds. (§5.)
- **Deploy & migrations are manual** — Luke drag-drops `dist/` to Netlify and runs
  SQL in the Supabase dashboard himself; hand him a current `dist/` + the
  pending-migration list, and **don't deploy via API or auto-run migrations unless
  asked**. (The old "lean token use / keep checks minimal" rule is retired — Luke is
  on the max plan and wants thoroughness; verify wherever a change is observable.)
- **Migrations are applied by hand** — Luke runs SQL in the Supabase dashboard.
- **Never log in or enter credentials** on Luke's behalf.

## 4. Tech architecture

| Area | Choice |
|---|---|
| Stack | Vite + React 19 + TypeScript (strict; `noUnusedLocals`/`noUnusedParameters`) |
| Styling | Plain CSS with custom properties (design tokens in `src/index.css`); **no Tailwind** |
| Type-check / build | `npm run build` (= `tsc -b && vite build`) — use as the type-check |
| Dev server | `npm run dev` → `:5173` (preview via `.claude/launch.json` → `scripts/dev.cmd`) |
| Backend | **Hosted** Supabase (no Docker / no local stack); env in `.env.local` |
| Migrations | `supabase/migrations/*.sql`, applied manually via the dashboard SQL editor |
| Deploy | Luke drag-drops `dist/` to Netlify → **gameslop.io** (site `bucolic-seahorse-c61405`) |

**Key files**
- `src/lib/supabase.ts` — client; exports `isSupabaseConfigured`; degrades gracefully when env vars are missing.
- `src/auth/AuthProvider.tsx` — session context: `useAuth()` → `signInWithOAuth('discord'|'google')`, `signInWithMagicLink`, `signOut`.
- `src/components/GamePlayer.tsx` + `GameFrame.tsx` + `src/lib/sandbox.ts` — the game player, framing, and secure sandbox.
- `src/lib/games.ts` — `submitGame`, `updateGame`, `publishGame`, `publishRevision`, `getOrCreateRevision` (`publish*` are code-only names; the UI verb is *Serve*).
- `src/lib/creators.ts` — achievements, rarity (`haloTier`), leaderboard helpers.
- `src/index.css` — design tokens + all component CSS.

**Sandbox security:** games run in `<iframe sandbox="allow-scripts allow-pointer-lock">` — **never** `allow-same-origin` (guarded by `assertSafeSandbox`), plus a strict CSP. They're an opaque null origin, walled off from gameslop.io.

**Environment quirks (Luke's machine):** Node is a portable install at `%LOCALAPPDATA%\nodejs` — prefix PATH in PowerShell: `$env:Path = "$env:LOCALAPPDATA\nodejs;$env:Path"`.

## 5. Brand & design system

- **Tokens** (`src/index.css`): `--bg #14160e`, `--card #20241a`, `--border #343a28`,
  `--text #ece7d6`, `--text-dim #a8a796`, `--slop #bcd23b` (green = primary/action/alive),
  `--vermilion #f0512e` (downvote), `--cursed #a855f7` (purple = cursed accent),
  `--silver`, `--mythic #ff2d46` (rarest, glowing red — cooler/purer than vermilion),
  gold literal `#e3b341` (NOT a token), `--radius` 10px, `--radius-lg` 16px.
- **Fonts:** Bricolage Grotesque (display), Inter (UI), JetBrains Mono (mono).
- **Color governance:** green dominant + the universal "action/alive" language;
  purple owns the *cursed* domain + ambient atmosphere only; never co-equal. See
  `gameslop-color-governance` memory.
- **Glass bevel house style:** a directional, top-right-lit `::after` overlay on
  cards / banner / trophy case / static action bar, so a card reads as one glass
  object. Card face stays flat.
- **Motion:** reveal-on-scroll bloom (`feed-rise` curve `cubic-bezier(.22,1,.36,1)`),
  springy `modal-pop` (`.34,1.56,.64,1`), the cabinet "power-on", cursed-energy
  breathing. Celebrations are **graded by rarity** (Common = tiny → Mythic = a
  dimmed red glowing moment). Full reference: [`design-playbook.md`](design-playbook.md).
- **Rarity ladder (5 tiers):** Common → Rare → Epic → Legendary → Mythic, driven
  per-achievement by `rarity` (1–5), `haloTier = rarity−1`. Colours: silver / slop
  green / cursed purple / gold `#e3b341` / mythic red. Each full category is a
  Common→Mythic climb; Mythic is rare by virtue of hard thresholds.

### Words we use

The brand verb is **Serve** — "Serve slop" makes a game public. **"Publish" is
purged from all user-facing copy** (it survives only as code: `publishGame`,
`publishRevision`, the DB enum `status:'published'`). The edit-then-republish button
is **"Serve changes."**

Two independent axes describe a game: **Serve** (is it public at all?) and **List**
(is it on the menu / in the feeds?) — listing is a sub-state of being served, with
its own verbs **Unlist / Relist**.

**Flavor stays atmospheric; states stay plain.** A metaphor used as a *functional
label* forces explainer text to decode it — so the brand voice lives in the verb
(**Serve**) and the section names (**Served slop**; the owner's private
drafts+unlisted workspace is **"In the kitchen"**), while the states themselves use
plain, definitive words: **Draft**, **Unlisted**, **Served**, **Removed**. ("Removed"
is a moderation *outcome*, not a state a creator chooses.) Full state + access model
in [`drafts-and-submission.md`](drafts-and-submission.md).

## 6. Feature map (how each piece relates to the whole)

1. **Discovery / feed** (`Home`) — browse, sort (hot/new/top/playtime/cursed), device filter. Guest-accessible. The front door.
2. **Game player & framing** — the core magic. Detection classifies a game into one of three regimes (**fixed / fluid / dom**) via two hidden probe iframes. **In-page rendering is always RAW** (passthrough — the game frames itself; GameSlop adds no on-page scaling/letterbox). The editor **"Display"** control is **two orthogonal axes**: **orientation** (the cabinet cycle — Auto / Widescreen / Portrait, + Custom behind a reveal) and a per-game **fullscreen lever — "Fill the screen" vs "Keep its shape"** (stored in `fov_mode`, intent-mapped so "Fill" always actually fills for the game type). Detection runs **editor-only** (the `detectShape` prop); the probe-free **public player reads BAKED stored columns** (`orientations`, `fov_mode`, `frame_w/frame_h`), so the editor freezes the detected shape at Serve. The **zoom-fairness system** (frame locked at load; max-fill + universal zoom-gesture block in fullscreen) still applies. **Important nuance:** world-lock (the `magnify` path) protects a *game's OWN internal scoring* — a bigger view must not reveal more of that game's world and grant an edge inside it. It is **NOT** about GameSlop's own leaderboards, which rank engagement (plays / playtime / votes / curses) and count every game identically regardless of how it's framed. **Read before touching:** [`game-player.md`](game-player.md) (mechanics) + [`framing-fullscreen-model.md`](framing-fullscreen-model.md) (the locked fullscreen + orientation model).
3. **Submission & drafts** — create-draft → preview / phone-test (QR + real `/g/<slug>` link) → **Serve**. Drafts are auto-saved and owner-editable, kept out of the feeds — but **link-only, not owner-gated** (anyone with the URL can play; same access tier as unlisted). Live edits go through a private "working copy" (revision) that promotes onto the parent. The Display control lives here. Deep dive: [`drafts-and-submission.md`](drafts-and-submission.md).
4. **Voting / reactions** — upvote/downvote, the **cursed** (☠) reaction, and **loved/favorite** (★). Login-gated. Feeds the leaderboards + achievements.
5. **Profiles** (`/@handle`) — player & creator stats, the **trophy case** (lit display cabinet), and the achievements modal. Game sections: **Served slop** (published; an "Unserved edits" badge appears on a card when a working copy is open), **In the kitchen** (owner-only private workspace: **Drafts** + **Unlisted** subgroups, removed tucked in a disclosure), and **Favorited slop**. Guest-viewable; own-profile gets edit + celebrations.
6. **Achievements / trophies** — a fully **data-driven** catalog in Supabase (each row: category, audience, metric, threshold, tier, rarity). `sync_achievements` grants generically. Trophy case + per-achievement detail pages + a progression dashboard (overview %, "closest to unlocking", "recently unlocked").
7. **Celebrations** — the unlock moment. v1 = a rarity-graded **profile reveal** (fires on own-profile load via a localStorage "seen" ledger that seeds silently on first run). Phase 2 (in-the-moment action toasts, app-wide header pull-signal) is **deferred**.
8. **Leaderboards** — creator boards (top / playtime / cursed) with time windows; feeds the *leaderboard* & *reign* achievements. (`fetchBoardLeaders`/`get_board_leaders` exists but is **not yet wired into UI** — decide: build or remove.)
9. **Mobile-friendly** — a self-certified "works on mobile" badge (`device_optimization`) plus a community works/broken vote that can dispute it.
10. **Slopling mascot** — a planned rigged character (vector / Rive / Lottie) for reactions/emotes. Free-route plan + art brief: [`slopling-mascot-plan.md`](slopling-mascot-plan.md), [`slopling-art-brief.md`](slopling-art-brief.md). Assets pending from Luke.

## 7. Current state & roadmap

**Recently shipped (in code; some need migrations run):**
- **Framing engine — current model (2026-06-23); the active work area.** The single old "Fit to screen" lever was split into **two honest axes**: in-page rendering is now **always Raw**, and a per-game **fullscreen "Fill the screen / Keep its shape"** control (intent-mapped — "Fill" maps to whatever fills *that* game type: scale-up for a fixed canvas, reflow for a fluid/page game; the lever shows for **every** code game). Detection moved **editor-only** (`detectShape`); the public player is **probe-free** and reads baked columns. At Serve the editor **bakes** the type-correct fullscreen default + the concrete shape: a portrait game → `portrait`, a non-standard square/4:3/page game → `custom` + `frame_w/frame_h` (the only detection-free way to land a non-wide/non-portrait aspect on the public player), everything else → `auto`. Design + build/fix log: **[`framing-fullscreen-model.md`](framing-fullscreen-model.md)** (the locked model) and [`framing-decouple-plan.md`](framing-decouple-plan.md) (history); creator help: [`why-doesnt-my-game-fit.md`](why-doesnt-my-game-fit.md). Migrations **00028–00034** implement it (orientations text col → fov → shapes → intervention spectrum [raw/cabinet] → raw default → cabinet→raw bulk-convert) — **applied**. Regression suite: the 7 self-contained games in **`test-corpus/`**. **Canon:** never hide a creator lever even when auto "should" get it right.
- **URL-game sandbox relax + full-window "theater" route.** (1) Cross-origin URL games now get `allow-same-origin` (via `sandboxForUrl`) so their own cookies/storage/multiplayer server connections work — code games (and any URL resolving to our own origin) keep the strict, escape-proof sandbox. Fixes tinyskies-style multiplayer that broke under the null-origin sandbox. (2) New **`/play/<slug>`** route (`PlayPage`) renders just the game **filling the browser window** (not OS fullscreen — tab chrome stays), via a new `GamePlayer` `fillViewport` prop that reuses the fullscreen sizing + zoom-fairness lock. One route serves **both** code (`srcdoc`) and URL games. (3) An unobtrusive **"⛶ open in new tab"** button on the detail page action bar + the draft `PreviewPage`. URL games open our **wrapper** (keeps players on gameslop.io) with an "open original ↗" escape hatch for un-embeddable games. Behaviour: responsive games fill + FOV-resize, fixed/slop games letterbox, competitive 2D stays fairness-locked. **Caveats / follow-ups:** the *full* FOV-on-resize for responsive **code** games still waits on the future **RAW regime** (they stay world-locked, capped at `MAX_LOGICAL_W` 1280); URL games get FOV now (unframed). **Playtime is NOT yet tracked on the theater route** — if `/play` becomes the primary play surface, port the `recordPlay`/activity-beacon logic from `GameDetail` (or extract a shared hook). **Needs Luke's localhost verify:** tinyskies URL multiplayer connects; theater fills the window for code + URL games; back/open-original pills work.
- 5-tier rarity recalibration → **migration `00025_rarity_recalibration.sql`** (run in Supabase).
- Creator "Display" framing control + custom sizes → **migration `00026_game_framing.sql`** (adds `frame_w`/`frame_h`, the `custom` size, updates `publish_revision`).
- Unlock celebration v1 (profile reveal).
- Zoom-fairness: in-page frame locked; fullscreen max-fill (DOM fill cap 1→3); universal zoom-gesture block while fullscreen (ctrl/⌘+wheel + pinch solid; keyboard +/− best-effort, browser-dependent).
- **Fullscreen-when-zoomed-out fix:** the fullscreen upscale cap is now a **device-pixel** cap (`3 / dpr` in CSS terms, never tighter than the in-page `3`), not a CSS-pixel cap. Browser zoom-out inflates `window.innerWidth/Height` and drops `devicePixelRatio` below 1, so the old fixed CSS cap of 3 left games pillar/letter-boxed in fullscreen and drawn at the shrunken dpr. Now `fixed`/`dom`/`fluid` all **max-fill the physical screen regardless of zoom**; `fixed` games (intrinsic, dpr-independent buffer) also come back at full resolution. (`recompute()` in `GamePlayer.tsx`; zoom fires `resize`, so it recomputes live.) **Caveat:** `fluid`/`dom` games keep their logical render size locked (fairness / shape-stability), so their *buffer* is still drawn at the zoomed-out dpr — they now fill but can read a touch soft under extreme zoom-out; for sharpness see the dpr-shim below. **Needs real-browser zoom verification by Luke** (the preview can't simulate zoom).
- **Resolution under zoom — CSS `zoom` magnification (primary), transform+dpr-shim (guarded fallback):** the obvious "viewport-decoupling" fix was killed by a 10-agent adversarial workflow (desktop ignores iframe viewport-meta width; iframe visual viewport == layout viewport, so it'd leak world-extent AND not raise resolution; `__gameslop_lockview` is a desktop no-op). What shipped: magnify the iframe with **CSS `zoom: box.scale`** instead of `transform: scale`. `zoom` re-rasterizes at the magnified density, so the whole game — canvas **and** its HTML/text overlays (Turkey Breakout's intro, etc.) — stays sharp, while `innerWidth` stays `box.rw` (fairness intact; verified in Chrome — zoom keeps innerWidth, raises real dpr). Guard: the measure script's `vw` (innerWidth) is watched; if a browser changes innerWidth under zoom, `zoomSafe` flips and we fall back to `transform` + the `devicePixelRatio` shim (canvas sharp, text soft). The shim (`sandbox.ts`, `window.devicePixelRatio = native × multiplier`) is now just that fallback + the canvas redraw-nudge. `innerWidth` is never touched on either path → fairness by construction. Status: the dpr-shim's **canvas** sharpness was confirmed by Luke in Chrome (gameplay sharp; only DOM/text overlays were still soft — what the `zoom` switch targets). **Awaiting Luke's verify** that the `zoom` switch sharpens the text too, plus a Safari/Firefox check (zoom innerWidth behavior → guard fallback). `zoom` innerWidth-invariance + dpr-raise verified in-tool on Chrome.
- **Portrait-bars zoom-leak fix:** the fullscreen zoom-block lives in two mirrored places — the in-iframe block (`sandbox.ts`, covers the game) and the page-level block (`GamePlayer`'s `expanded` effect, covers the `.play-stage` "bars" around a pillar/letter-boxed game). The page-level one was missing the Safari/trackpad `gesturestart/change/end` handlers, so pinch-zoom escaped over the big side-bars a **portrait** game shows on a widescreen monitor (widescreen fills the screen → no bars → the in-iframe block hid the gap). Added the gesture handlers so both blocks cover the same gesture set. **Also needs Luke's real-browser verify** (pinch-zoom over the bars of a portrait game in fullscreen).

- **Static thumbnails (cover images) — built, migration `00027` applied:** thumbnails are now STATIC images (`games.cover_url`), not live game iframes — fed by a creator **upload** (cropped to 16:10 via `CropModal`), a **captured** gameplay frame, or an **auto** snapshot taken at serve. Rendered as `<img object-fit:cover>` (instant zoom resize, no scrollbars, no wall-of-live-games perf cost). Falls back to the live frozen iframe when there's no cover yet and the game is capturable. Capture: `buildGameDoc` `{__gameslop_capture}` handler → `GamePlayer.capture()` (now `forwardRef`) → `saveCover` (storage `covers` bucket + `set_game_cover` RPC). `cover_url` threads through `FeedGame`/`PreviewGame`, both feed RPCs, and `publish_revision`. **Migration `00027_game_thumbnail.sql` applied** (covers bucket + RLS + `set_game_cover` RPC + feed/revision wiring live). Also retires the thumbnail zoom-lag (a real `<img>` resizes perfectly). Deep dive: [`drafts-and-submission.md`](drafts-and-submission.md).

**Open / next:**
- **Game-player frontiers** — the three-layer model (World/Frame/Density) is solid for desktop `code` games, but a multi-agent audit surfaced coverage/verification gaps tracked in [`gameplayer-frontiers.md`](gameplayer-frontiers.md). Three are **critical**: (C1) a game calling its own `requestFullscreen` escapes the whole framing/fairness stack; (C3) the 3s detection-timeout fallback renders a no-`nat` frame at 100% with no world lock (unfair for a slow fluid game); and the **fairness channels** `screen.width`/`visualViewport` aren't locked/shimmed (only `innerWidth` is). Plus: url-game framing, mobile/touch pinch, and cross-browser `zoom`. Decide which to fix vs accept.
- Celebration **Phase 2** — in-the-moment action toasts (needs new sync hooks) + app-wide header "unseen trophy" pull-signal (needs a login-time sync).
- **Slopling** — needs real assets before implementation.
- **board-leaders** — wire the leaderboard-leaders RPC into UI, or remove the unused client fn + type + RPC.
- Supabase: magic-link auth verified; **Discord/Google OAuth apps still pending.**

## 8. Deep-dive docs & memory

- [`game-player.md`](game-player.md) — framing system, the 3 regimes, the **three-layer model** (World/Frame/Density), the zoom/fairness rules, hard-won pitfalls. **Read before editing framing.**
- [`framing-fullscreen-model.md`](framing-fullscreen-model.md) — the **LOCKED** fullscreen-FOV + orientation model: the two-axis "Fill the screen / Keep its shape" control, the Serve-time bake (detection → stored columns), per-corpus expected behavior, the concrete code map. **The build spec for the current framing.**
- [`framing-decouple-plan.md`](framing-decouple-plan.md) — how/why the old single "Fit to screen" lever was decoupled (rationale + history, superseded by the locked model above).
- [`why-doesnt-my-game-fit.md`](why-doesnt-my-game-fit.md) — creator-facing help: the box-vs-game mental model, the realistic levers, the fullscreen diagnostic, the "make my game responsive" prompt.
- [`gameplayer-frontiers.md`](gameplayer-frontiers.md) — known gaps & the verification matrix (cross-browser, url games, mobile, self-fullscreen escape, fairness channels, perf). What's left before the player is "fully solved."
- [`drafts-and-submission.md`](drafts-and-submission.md) — draft/revision mechanics, the Display control, publish flow.
- [`design-playbook.md`](design-playbook.md) — motion, feel, dopamine, brand moments.
- [`slopling-mascot-plan.md`](slopling-mascot-plan.md) + [`slopling-art-brief.md`](slopling-art-brief.md) — the mascot.
- **Auto-memory** (`~/.claude/projects/.../memory/`) holds cross-session facts (color governance, framing system, rarity ladder, deploy/Supabase status, env quirks). It's recalled automatically; this doc is the human-readable companion.

## 9. How we work (conventions)

- Build (`npm run build`) is the type-check; run it before considering a change done.
- Verify live in the preview wherever a change is observable (per the preview workflow); the build (`npm run build`) is the type-check for everything else.
- The preview tab is throttled — screenshots often time out; prefer CSSOM/DOM reads via `preview_eval`. It **cannot simulate browser zoom** (resize ≠ zoom), so zoom behaviour must be verified by Luke on a real browser/deploy.
- Migrations are written to `supabase/migrations/` and **run by Luke** in the dashboard.
- Keep `CLAUDE.md` lean; put depth here and in the deep-dive docs.

# GAMESLOP Submission & Drafts — Vision, UX & How It Works

Canonical reference for how a creator gets a game onto GAMESLOP. Pairs with
[`game-player.md`](game-player.md) (which covers how a game is *framed* once it's
on a page). Read this before changing `SubmitGame`, `PreviewPage`, or the
draft/publish functions in `src/lib/games.ts`.

---

## Vision

**Create draft → preview → test on your phone → refine → Serve.**

A draft is a **living, always-saved, private workspace**. You paste a game, and
from then on it's yours to shape — previewing it, testing it on a real phone, and
tweaking it — with **nothing to "save"**. It's public only when you choose to
**Serve** it.

## Mission

Make publishing feel safe and frictionless: the creator never fears losing work or
accidentally exposing something half-finished, and never has to think about
"saving." The system handles persistence and privacy; the creator handles taste.

---

## The flow

1. **Header → "Serve slop"** (`handleServeSlop` in `App.tsx`). Requires login —
   this is one of the few gated actions (guest-first everywhere else).
2. **`/submit` → `SubmitGame`** form: title, description, code-or-URL. The button
   reads **"Create draft"**. On submit, `submitGame()` inserts a row with
   `status:'draft'` and routes to the draft page.
3. **`/preview/:slug` → `PreviewPage`** (owner-only editing workspace): the draft
   workspace — live preview, editable fields, the phone-test card, and the serve actions.
4. **Serve Slop** → `publishGame()` sets `status:'published'` and the game goes
   live at `/g/:slug` (`GameDetail`).

## Game states & access (the real model)

A game's *access tier* and its *feed visibility* are two separate things — collapsing
them is what makes drafts confusing. Four states, two axes: **Serve** (is it public at
all?) and **List** (is it on the menu / in the feeds?). Listing is a sub-state of being
served, so the states form a lifecycle, not a grid.

| State (user label) | Code enum | In feeds? | Playable by `/g/<slug>` link? | Plays logged? | Votes / reacts / comments? |
|---|---|---|---|---|---|
| **Draft** | `draft` | No | **Yes — anyone with the link** | No | No (action bar hidden) |
| **Served** | `published` | Yes | Yes (also enumerable in feeds) | Yes | Yes |
| **Unlisted** | `unpublished` | No | **Yes — anyone with the link** | Yes | Yes |
| **Removed** | `removed` | No | No — owner + admins only | No | No |

**Draft and unlisted are the SAME access tier.** `get_game_by_slug` returns *published*,
*unlisted*, **and drafts** to anyone holding the exact `/g/<slug>` link — a draft is
**not** owner-gated. "Private" here means *secret-link privacy* (an unguessable slug,
absent from every feed, not enumerable), **not** auth-gated "only you." Only **removed**
games are link-blocked for non-owners. Source of truth:
`supabase/migrations/00018_drafts_play_by_slug.sql` (`g.status <> 'removed'` OR owner OR
admin). Owner-only gating applies to the **editing workspace** (`/preview/:slug`), not to
playing the game.

What separates a draft from an unlisted game is therefore **lifecycle, not access**: a
draft is pre-first-serve and *inert* (plays not logged, no votes/reacts/comments, not
counted in stats), while unlisted is *live-grade* (plays logged, interactions on) but
pulled from the public feeds. So draft → unlisted isn't a change in *who can reach it* — it's a
change from **inert** to **live**.

Because the slug never changes on Serve, the phone-test QR link, the unlisted share link,
and the eventual public link are all the **same** `/g/<slug>` URL (continuity); only a
per-edit working-copy *revision* gets a throwaway slug. `removed` is a moderation
*outcome* (admin-set), not a state a creator chooses.

**Where these surface on the profile (`ProfilePage`):** published games fill the public
**Served slop** section — with an "✏️ Unserved edits" badge on a card when an open working
copy exists (linking straight to its draft). Everything not in the feed lives in the
owner-only **In the kitchen** section, grouped into **Drafts** and **Unlisted** subgroups
so the two never interleave; **removed** games sit in a quiet collapsible below. There is
deliberately **no separate "Edits" section** — an edit belongs to its live game (the badge),
not a list of its own.

---

## The draft page (`PreviewPage`)

### Always-saved, never a "Save" button
Edits **auto-save** ~0.8s after you stop typing (`updateDraft`), driven by a
debounced effect. A live **status chip** by the heading shows `Saved ✓` / `Saving…`
/ `⚠ Couldn't save`. The page states its situation plainly on arrival:
*"Draft — auto-saved to your profile and kept out of the feeds until you
Serve it."* (We say it directly because implication alone left people unsure whether a
draft was public. Note: a draft is *link-only*, not owner-locked — anyone you send the
link to can play it; it just never appears in a feed.)

- **Serve Slop** — makes it live (Served).
- **Exit** — leaves; flushes a final save first so an edit made within the
  debounce window isn't lost. The draft stays in the kitchen on your profile.
- **Delete draft** — destroys it (two-step confirm). Distinct from Exit.
- **Update preview** — re-runs the in-page player with the latest code (manual,
  because re-running the iframe on every keystroke would thrash).

### Test it on your phone
A card shows a **QR code + link** to play the draft on any device with **no login**.
- The link is the game's real `/g/<slug>` URL — the same one it gets once
  served, so there's no throwaway token to mint or invalidate. Drafts are
  playable by slug because `get_game_by_slug` returns them to **anyone with the
  exact link** — same as published and unlisted (migration `00018`); a draft just
  never appears in a feed. `GameDetail` renders it with a "🧪 Draft"
  banner and hides the vote/comment bar until it's Served.
- The QR is generated **client-side** (`qrcode.react`) so the link never hits a
  third-party service.
- The link points at the **public origin** (gameslop.io, via `src/lib/origin.ts`),
  not localhost, so a phone can actually reach it. Because edits auto-save, the
  link always reflects the latest code.

### Thumbnail (cover image)
Thumbnails on cards are **static images** (`games.cover_url`), not live game iframes —
consistent, fast, and zoom-perfect (`<img object-fit:cover>`). The draft page has a
**Thumbnail** control with three ways to set it (priority: upload > capture > auto):
- **📸 Use current frame** — snapshots the game's **canvas** (`GamePlayer.capture()` →
  `buildGameDoc`'s `toDataURL` handler), then opens the crop tool to frame it. Captures the
  canvas only, not surrounding HTML controls. Play to a good moment first. (A Region-Capture
  screen-grab of the whole frame was tried and dropped — it needed a browser permission prompt
  per capture. For a full-frame thumbnail incl. controls, use **Upload**.)
- **⬆ Upload image** — pick a file → the same `CropModal` (drag + zoom to frame it to
  16:10) → webp. Also the answer for un-photographable games (external/url, pure-DOM).
- Both paths share **`CropModal`** (`src` = a data URL); only the auto-default at serve
  skips it (center-crops the opening frame).
- **Remove** — clears it back to auto.
- **Auto default:** if none is set, `ensureCover()` snapshots the current frame at
  **Serve / Publish changes**, so every served game gets a cover.

`saveCover()` (`games.ts`) uploads to the `covers` storage bucket at `<uid>/<gameId>.webp`
and persists via the owner-only `set_game_cover` RPC; `cover_url` is carried by
`publish_revision` and `getOrCreateRevision`, and surfaced by the feed RPCs. **Requires
`supabase/migrations/00027_game_thumbnail.sql`** (bucket + RLS + RPC + feed/revision wiring).

### Mobile-friendly & orientation
- A single **"It works on mobile"** checkbox (self-certified after testing) sets
  `device_optimization` → a "📱 Mobile friendly" badge. No platform picker.
- The **Display** control (the orientation cycle + the fullscreen "Fill the screen /
  Keep its shape" lever) **bakes into stored columns at Serve**: the declared shape
  set → `orientations` (a non-standard square/4:3/page shape also bakes
  `frame_w/frame_h`); the fullscreen choice → `fov_mode`. Detection runs editor-only
  (the `detectShape` prop); the bake fires in the player's `onDetect` callback, and a
  manual shape tap fires `onToggleOrient`. (`best_orientation` is legacy-only now —
  Serve writes `'any'`.) Full model: [`framing-fullscreen-model.md`](framing-fullscreen-model.md).

---

## Guiding principles

- **A draft is always saved.** No save button, ever; persistence is the system's
  job, not the creator's.
- **Private by default, public by choice.** Nothing is public until Serve.
- **Say the safety part out loud.** Privacy/auto-save are stated, not just implied.
- **Test before you ship.** Phone-testing is a first-class step, not an afterthought.
- **Guest-first elsewhere.** Only submitting (and vote/react/comment) needs login.

## Key files
- `src/pages/SubmitGame.tsx` — the create-draft form
- `src/pages/PreviewPage.tsx` — the draft workspace (auto-save, test card, publish)
- `src/pages/GameDetail.tsx` — also serves the by-slug draft test view (playable by
  anyone with the link; shows the "Draft" banner, hides vote/comment for drafts)
- `src/lib/origin.ts` — `gameUrl(slug)` + the public origin used for test links
- `src/lib/games.ts` — `submitGame`, `updateDraft`, `publishGame`, `deleteGame`,
  `setGameStatus`
- `supabase/migrations/00018_drafts_play_by_slug.sql` — `get_game_by_slug` returns
  drafts to their owner (supersedes the dropped `00017` token approach)

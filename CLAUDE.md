# GAMESLOP — project notes

Platform where people post small AI/LLM-made browser games; others discover,
play, and vote. Tongue-in-cheek GameStop pun. People bring games made anywhere
**or** make them in **GameSlop Studio** (the BYOK AI game-maker, `/studio`); the
feed ranks every game the same, wherever it came from. (The old "the app never
generates games" rule was retired 2026-06-30 when Studio was greenlit — Studio is
one on-ramp among several, never a ranking advantage; paste-from-anywhere stays a
first-class, equal path.)

> **Full picture →** [`docs/overview.md`](docs/overview.md) is the project bible:
> vision, design system, the complete feature map, tech architecture, current
> state, and roadmap. Read it at the start of a fresh session; this file is just
> the always-loaded directives.

## Hard rules

- **Guest-first:** browsing and playing NEVER require an account. Login gates
  only: vote, react, comment, submit a game. No signup walls, ever.
- **Design system** (see README table + `src/index.css` tokens): dim grimy
  cafeteria/arcade. Expressive in brand moments (header, buttons, badges),
  calm/scannable in feeds. Display font Bricolage Grotesque, UI Inter, mono
  JetBrains Mono. Avoid cream+serif startup look and pure-black+neon look.
- **Vocabulary:** the public verb is **Serve** — never "Publish" in UI (that word
  is code-only: `publishGame`, `publishRevision`, DB `status:'published'`). The
  edit-then-republish button is **"Serve changes."** State labels are plain,
  definitive words — **Draft**, **Unlisted**, **Removed** (published games sit under
  **"Served slop"**); flavor stays atmospheric (the owner's private drafts+unlisted
  profile section is **"In the kitchen"**), never a state label. Draft & unlisted are
  the *same* link-only access tier — anyone with the `/g/<slug>` URL can play; just
  not in feeds; not owner-gated. Full model →
  [`docs/drafts-and-submission.md`](docs/drafts-and-submission.md).

## Environment quirks (this machine)

- Node is a **portable install** at `%LOCALAPPDATA%\nodejs` — new shells may
  not have it on PATH; prefix commands with
  `$env:Path = "$env:LOCALAPPDATA\nodejs;$env:Path"` in PowerShell.
- No Docker → no local Supabase stack; the project uses a **hosted** Supabase
  project. Frontend env vars in `.env.local` (see `.env.example`).
- Dev server for the preview panel: `.claude/launch.json` → `scripts/dev.cmd`.

## Architecture

- Vite + React 19 + TS, plain CSS with custom properties (no Tailwind).
- `src/lib/supabase.ts` — client; exports `isSupabaseConfigured`, app must
  degrade gracefully when env vars are missing.
- `src/auth/AuthProvider.tsx` — session context: `useAuth()` →
  `signInWithOAuth('discord'|'google')`, `signInWithMagicLink`, `signOut`.
- SQL migrations in `supabase/migrations/` (applied via dashboard SQL editor
  for now). `profiles` is auto-created per user by trigger.
- **Game player** (`src/components/GamePlayer.tsx` + `GameFrame.tsx` +
  measure script in `src/lib/sandbox.ts`): in-page rendering is **always Raw**
  (the game frames itself; no on-page scaling/letterbox). Shape/orientation +
  fullscreen behavior are **baked at Serve** into stored columns (`orientations`,
  `fov_mode`, `frame_w/frame_h`); detection (two hidden probe iframes → fluid/
  fixed/dom regime) runs **EDITOR-ONLY** via the `detectShape` prop, so the public
  player is **probe-free** and reads the baked columns. Current canon →
  [`docs/framing-fullscreen-model.md`](docs/framing-fullscreen-model.md); engine
  internals & pitfalls → [`docs/game-player.md`](docs/game-player.md). **Read
  before touching framing.**
- **Submission & drafts** (`SubmitGame` → `PreviewPage`, publish helpers in
  `src/lib/games.ts`): create-draft → preview/phone-test → Serve. Drafts are
  auto-saved and owner-editable; the draft page shows a real `/g/<slug>` test link
  + QR. **A draft is link-only, not owner-gated** — `get_game_by_slug` returns it
  to anyone with the exact slug, same as unlisted/published; only the `/preview`
  editing workspace is owner-gated. Vision and mechanics in
  [`docs/drafts-and-submission.md`](docs/drafts-and-submission.md).

## Commands

- `npm run dev` — dev server on :5173
- `npm run build` — tsc + vite build (use this as the type-check)

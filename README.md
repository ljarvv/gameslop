# GAMESLOP 🥄

A platform for posting small AI-made browser games and voting the gems out of
the slop. GAMESLOP doesn't generate games — it hosts, shares, and ranks them.

**Guest-first:** anyone can browse and play without an account. Login is only
needed to vote, react, comment, or submit ("serve") a game.

## Stack

- React 19 + TypeScript + Vite
- Supabase: auth (Discord, Google, magic-link email), Postgres, storage

## Getting started

```sh
npm install
npm run dev        # http://localhost:5173
```

The shell runs without Supabase credentials (auth actions are disabled until
configured). To enable auth, follow [SUPABASE_SETUP.md](./SUPABASE_SETUP.md),
then copy `.env.example` to `.env.local` and fill in your project values.

> Note for this machine: Node is a portable install at `%LOCALAPPDATA%\nodejs`
> (on the user PATH). `scripts/dev.cmd` launches the dev server with that PATH
> set — used by `.claude/launch.json`.

## Design system

Dim, grimy cafeteria/arcade canteen. Dark, not flat black. Expressive in brand
moments, calm in data areas.

| token | value |
| --- | --- |
| background | `#14160E` |
| cards | `#20241A` |
| borders | `#343A28` |
| text | `#ECE7D6` |
| slop green (primary) | `#BCD23B` |
| vermilion (active vote) | `#F0512E` |
| silver (secondary/medals) | `#C9CCBA` |

Fonts: **Bricolage Grotesque** (display) · **Inter** (UI) · **JetBrains Mono**
(prompts, stats, labels). Touches: subtle film grain, tilt + light-sweep on
game-card hover, "SLOP" as a rotated green sticker in the wordmark.

All tokens live as CSS custom properties in [src/index.css](./src/index.css).

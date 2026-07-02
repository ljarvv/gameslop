# Slopling sprites

The `<Slopling>` component (`src/components/Slopling.tsx`) auto-discovers every
PNG/WebP in this folder at build time — drop a new pose in and it appears, no code
changes.

## Naming

```
slopling-<pose>.png          # single static frame
slopling-<pose>@<N>.png       # N-frame horizontal strip (1 row), CSS steps()
slopling-<pose>@<C>x<R>.png   # C-column × R-row grid sheet = C×R frames,
                              # walked left-to-right then top-to-bottom
```

`.webp` works too and is **preferred for big smooth-art sheets** — the chef &
wizard grids are WebP (~5× smaller than the same PNG). `<pose>` is the slopling's
`spriteKey` in `src/lib/sloplings.ts` (e.g. `chef` → `slopling-chef@10x5.webp`).
Cells **must be square** (the component scales each cell to a square, so a
non-square frame stretches — pad to square if your source frames aren't).

Examples:
- `slopling-idle@36.png` — 36-frame idle (1-row strip; the current animated mascot).
  A single `steps(36)` stepper drives it, so every frame is exactly evenly timed
  (an 8s loop at the component's default 4.5fps). Preferred over a grid sheet for
  exactly this reason — one stepper can't desync.
- `slopling-idle@4.png` — 4-frame idle/bubble loop (1-row strip)
- `slopling-loading@4.png` — bubbling (optional; falls back to idle)
- `slopling-empty.png` — shrug / looking around (empty states)
- `slopling-404.png` — melted puddle (not-found page)

## Format rules (keep consistent across ALL poses)

- **PNG with transparent alpha.** No baked background or drop shadow.
- **Square canvas, identical size for every file** (e.g. 64×64). For a strip,
  width = `frames × frameHeight` (e.g. a 4-frame 64px strip is 256×64).
- **Same body position & baseline in every file** — Slopling centered on the
  same invisible floor line, headroom up top for the aura. This registration is
  what lets poses/costumes swap later without him jumping around.
- Authored on a clean pixel grid (we upscale with `image-rendering: pixelated`,
  so soft/gradient edges will look muddy).

## Used by

idle → header · loading → loading states · empty → empty states · 404 → NotFound.
Missing poses fall back to `idle` (except `empty`/`404`, which keep an emoji
placeholder until authored).

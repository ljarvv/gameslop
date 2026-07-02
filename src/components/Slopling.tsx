import type { CSSProperties } from 'react'

// Slopling — the GameSlop mascot. Sprites live in src/assets/slopling/ named
// `slopling-<pose>.png` (single frame), `slopling-<pose>@<N>.png` (an N-frame
// horizontal strip), or `slopling-<pose>@<C>x<R>.png` (a C-column × R-row grid
// sheet, walked left-to-right then top-to-bottom = C×R frames). PNG or WEBP —
// WebP is preferred for the bigger smooth-art sheets (the chef/wizard grids
// compress ~5× smaller than PNG). Drop a new file in and it lights up
// automatically — no code change here. Square cells, please (the cell is scaled
// to a square, so a non-square frame would stretch).
const FILES = import.meta.glob('../assets/slopling/*.{png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

interface Sprite {
  url: string
  cols: number // frames per row
  rows: number // rows of frames (1 = a single-row strip or a static single frame)
}

const SPRITES: Record<string, Sprite> = {}
for (const [path, url] of Object.entries(FILES)) {
  const file = path.split('/').pop() ?? ''
  const m = file.match(/^slopling-(.+?)(?:@(\d+)(?:x(\d+))?)?\.(?:png|webp)$/)
  if (m) SPRITES[m[1]] = { url, cols: m[2] ? Number(m[2]) : 1, rows: m[3] ? Number(m[3]) : 1 }
}

/** Whether an exact pose sprite exists (no fallback) — lets call sites keep an
 *  emoji placeholder until that pose is authored. */
export const hasPose = (pose: string): boolean => pose in SPRITES

/** idle is the canonical base; anything missing falls back to it (then to any). */
function resolve(pose: string): Sprite | null {
  return SPRITES[pose] ?? SPRITES.idle ?? Object.values(SPRITES)[0] ?? null
}

export function Slopling({
  pose = 'idle',
  size = 48,
  fps = 4.5, // 36-frame idle → an ~8s loop (slow, dreamy)
  className = '',
  label,
  entrance = false,
  bob = false,
  still = false,
}: {
  pose?: string
  /** Frames per second for animated strips/grids. */
  fps?: number
  size?: number
  className?: string
  /** If set, announced to screen readers; otherwise the sprite is decorative. */
  label?: string
  /** Pop in with a spring on mount (one-shot). */
  entrance?: boolean
  /** Gentle idle bob/breathe (continuous). */
  bob?: boolean
  /** Freeze on the first frame — a still portrait (e.g. a chat avatar), no sprite walk. */
  still?: boolean
}) {
  const sprite = resolve(pose)
  if (!sprite) return null

  const { url, cols, rows } = sprite
  const frames = cols * rows
  const style: CSSProperties & Record<string, string | number> = {
    width: size,
    height: size,
    backgroundImage: `url("${url}")`,
    // The whole sheet, scaled so each cell is exactly `size`.
    backgroundSize: `${size * cols}px ${size * rows}px`,
  }
  // Layer independent animations: the sprite walk drives background-position,
  // while entrance/bob drive transform — different properties, so they compose
  // without fighting. A 1-row STRIP (rows===1, the canonical mascot) is a single
  // steps(cols) stepper — provably even, nothing to desync. A grid additionally
  // runs a Y stepper that advances one row per completed X-cycle; its period MUST
  // be exactly `rows` X-cycles or the two slowly drift apart (rounding each
  // independently is what caused that), so derive totalDur from the same rowDur
  // number rather than recomputing — `rowDur * rows` keeps them phase-locked to
  // the bit. The idle bob waits out the entrance via a matching delay. All of
  // these are killed at once by the reduced-motion guard (`.slopling { animation:
  // none !important }`), so no separate reduced-motion handling is needed here.
  const anims: string[] = []
  if (frames > 1 && !still) {
    const rowDur = cols / fps // seconds per row (one full X-cycle)
    if (cols > 1) {
      style['--slopling-end'] = `-${size * cols}px`
      anims.push(`slopling-play ${rowDur}s steps(${cols}) infinite`)
    }
    if (rows > 1) {
      style['--slopling-end-y'] = `-${size * rows}px`
      anims.push(`slopling-play-y ${rowDur * rows}s steps(${rows}) infinite`)
    }
  }
  if (entrance) anims.push('slopling-enter 520ms cubic-bezier(0.34, 1.56, 0.64, 1) both')
  if (bob) anims.push(`slopling-bob 2.8s ease-in-out ${entrance ? '520ms ' : ''}infinite`)
  if (anims.length) style.animation = anims.join(', ')

  return (
    <span
      className={`slopling ${entrance || bob ? 'slopling--anim' : ''} ${className}`.trim()}
      style={style}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}

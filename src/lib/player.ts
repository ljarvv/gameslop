// Distinct player shapes. The game player auto-fits by default; the fixed
// presets (and 'custom', a creator-set exact aspect via frame_w/frame_h) exist
// for the games auto-fit gets wrong. Any value other than 'auto_fit' is a
// forced shape — the player locks it (no orientation toggle).
export type PlayerSize =
  | 'auto_fit'
  | 'wide_16_9'
  | 'classic_4_3'
  | 'square_1_1'
  | 'mobile_portrait_9_16'
  | 'custom'

export type DeviceOpt = 'desktop' | 'mobile' | 'desktop_and_mobile'
export type Orientation = 'landscape' | 'portrait' | 'any'

// We no longer ask creators to pick a platform. Games just declare whether they
// work on a phone — a single "mobile friendly" flag. It's stored in the existing
// `device_optimization` column so no schema change is needed: friendly games keep
// 'desktop_and_mobile', desktop-only games use 'desktop'. ('mobile', from older
// data, still counts as friendly.) Default = friendly when unset.
export const DEVICE_MOBILE_FRIENDLY: DeviceOpt = 'desktop_and_mobile'
export const DEVICE_DESKTOP_ONLY: DeviceOpt = 'desktop'

/** True unless the game is explicitly desktop-only. */
export function isMobileFriendly(device: DeviceOpt | null | undefined): boolean {
  return (device ?? DEVICE_MOBILE_FRIENDLY) !== 'desktop'
}

/** Map the boolean flag back to the stored column value. */
export function deviceFromMobileFriendly(friendly: boolean): DeviceOpt {
  return friendly ? DEVICE_MOBILE_FRIENDLY : DEVICE_DESKTOP_ONLY
}

// --- Community "does it work on mobile?" consensus -------------------------
// Players test on a phone and vote works/broken. A percentage alone is noise
// at low counts (100% from one grumpy voter means nothing), so the verdict
// needs TWO gates: a minimum number of votes AND a works-rate threshold.
// 'disputed' = enough people have weighed in and too few confirm it works, so
// the badge's "mobile friendly" claim is in doubt (a soft flag for admins; it
// never auto-removes anything). Tune these two as vote volume grows.
export const MOBILE_VOTE_MIN = 1 // TEMP for testing — REVERT TO 5
export const MOBILE_VOTE_MIN_DEFAULT = 5 // ^ restore MOBILE_VOTE_MIN to this
export const MOBILE_WORKS_MIN_RATE = 0.5 // amber only when BELOW this works-rate
// → a strict majority (>50%) report broken. A 50/50 tie stays green/confirmed.
// (Was 0.6 — "mobile friendly should mostly just work"; tune later.)

export type MobileVerdict = 'none' | 'confirmed' | 'disputed'

export function mobileVerdict(
  works: number,
  broken: number,
): { total: number; worksRate: number; verdict: MobileVerdict } {
  const total = works + broken
  if (total === 0) return { total, worksRate: 0, verdict: 'none' }
  const worksRate = works / total
  if (total < MOBILE_VOTE_MIN) return { total, worksRate, verdict: 'none' }
  return {
    total,
    worksRate,
    verdict: worksRate < MOBILE_WORKS_MIN_RATE ? 'disputed' : 'confirmed',
  }
}

/** Aspect ratio (w/h) for each fixed preset. auto_fit has no fixed ratio;
 *  'custom' takes its ratio from the game's frame_w/frame_h. */
export const PLAYER_SIZE_AR: Record<Exclude<PlayerSize, 'auto_fit' | 'custom'>, number> = {
  wide_16_9: 16 / 9,
  classic_4_3: 4 / 3,
  square_1_1: 1,
  mobile_portrait_9_16: 9 / 16,
}

/** Clamp a custom aspect ratio to a sane range so a creator can't enter a size
 *  that breaks the layout (e.g. 1×9999). Roughly 1:4 → 4:1. */
export const clampAspect = (ar: number): number =>
  Number.isFinite(ar) && ar > 0 ? Math.max(0.25, Math.min(4, ar)) : 16 / 9

// --- Shape set (the player's cabinet cycle) -------------------------------
// A creator assigns a game one or more SHAPES to cycle through (the "Display"
// control). Stored comma-joined (priority-ordered) in games.orientations, e.g.
// 'auto', 'widescreen,portrait', 'auto,widescreen,custom'. The declared shape is
// the CABINET (outer frame): a responsive game FILLS it; a fixed/page game is
// letterboxed inside it (centered, never cropped). 'auto' = the game's detected
// natural shape; 'custom' = the creator's frame_w/frame_h aspect. The menu is kept
// deliberately small — Auto / Widescreen / Portrait, plus Custom behind an advanced
// reveal — so players never face a 5+ way toggle. (4:3 and Square were cut as jank;
// any stored legacy token outside this set is simply ignored by parseOrientations.)
export type OrientChoice = 'auto' | 'widescreen' | 'portrait' | 'custom'

/** Fixed cycle order, independent of the order chips were toggled on. */
export const ORIENT_PRIORITY: OrientChoice[] = ['auto', 'widescreen', 'portrait', 'custom']

/** Aspect ratio (w/h) for each CONCRETE built-in shape. 'auto' resolves at play time
 *  to the game's detected natural aspect; 'custom' uses the game's frame_w/frame_h. */
export const SHAPE_AR: Record<'widescreen' | 'portrait', number> = {
  widescreen: 16 / 9,
  portrait: 9 / 16,
}

/** Human label per shape (editor summary + player aria). */
export const SHAPE_LABEL: Record<OrientChoice, string> = {
  auto: 'Auto',
  widescreen: 'Widescreen',
  portrait: 'Portrait',
  custom: 'Custom',
}

/** Parse the stored column into a clean, priority-ordered, de-duped list. */
export function parseOrientations(raw: string | null | undefined): OrientChoice[] {
  if (!raw) return []
  const present = new Set(raw.split(',').map((s) => s.trim()))
  return ORIENT_PRIORITY.filter((c) => present.has(c))
}

/** Serialize a chip set back to the stored column (priority-ordered). */
export function serializeOrientations(choices: OrientChoice[]): string {
  return ORIENT_PRIORITY.filter((c) => choices.includes(c)).join(',')
}

/** One resolved stop in the player's cabinet cycle. */
export interface CabinetStop {
  key: OrientChoice
  ar: number // cabinet aspect ratio (w/h)
}

/** Resolve a declared shape set into the ordered, de-duped list of cabinet stops
 *  the player cycles through. 'auto' → the detected natural aspect; 'custom' → the
 *  creator's aspect. Stops with the same aspect collapse (Auto+Widescreen on a 16:9
 *  game ⇒ one stop), 'auto' keeping its priority slot. */
export function resolveShapeCycle(
  choices: OrientChoice[],
  ctx: { detectedAR: number; customAR: number },
): CabinetStop[] {
  const arOf = (c: OrientChoice): number =>
    c === 'auto' ? ctx.detectedAR : c === 'custom' ? ctx.customAR : SHAPE_AR[c]
  const out: CabinetStop[] = []
  for (const c of ORIENT_PRIORITY) {
    if (!choices.includes(c)) continue
    const ar = arOf(c)
    if (!Number.isFinite(ar) || ar <= 0) continue
    if (out.some((s) => Math.abs(s.ar - ar) < 0.01)) continue
    out.push({ key: c, ar })
  }
  return out
}

/** Tolerance for treating an aspect ratio as a named standard. */
export const AR_EPS = 0.06
/** True when `ar` is (near) the 16:9 widescreen standard. */
export const isWideAR = (ar: number): boolean => Math.abs(ar - 16 / 9) < AR_EPS
/** True when `ar` is (near) the 9:16 portrait standard. */
export const isPortraitAR = (ar: number): boolean => Math.abs(ar - 9 / 16) < AR_EPS

/** A human SHAPE word for an aspect — used for the player's toggle label and the
 *  editor's "Auto · <shape>" hint. A non-standard aspect (square-ish, a page shape)
 *  reads as "Best fit": Auto frames the game at its own natural shape. */
export function shapeWord(ar: number): string {
  return isWideAR(ar) ? 'Widescreen' : isPortraitAR(ar) ? 'Portrait' : 'Best fit'
}

/** Player-facing label for a resolved cabinet stop (Auto → its shape word). */
export function stopLabel(stop: CabinetStop): string {
  return stop.key === 'auto' ? shapeWord(stop.ar) : SHAPE_LABEL[stop.key]
}

// --- Detected game TYPE (orthogonal to shape) -----------------------------
// What KIND of game detection found — distinct from its shape/orientation. The three
// internal regimes (fluid / fixed / dom) collapse to two creator-facing behaviors,
// because fixed and dom letterbox identically: 'responsive' (fluid → FILLS the
// cabinet) and 'fixed' (fixed or page → one size, LETTERBOXED). 'linked' = a URL game
// (cross-origin: fills, can't be size-locked). Surfaced read-only in the editor so a
// creator understands why their game fills vs sits-in-bars — never a shape control.
export type GameType = 'responsive' | 'fixed' | 'linked'

// --- Field of view (FOV) ---------------------------------------------------
// How a game responds to a BIGGER screen (fullscreen / new tab). This is an axis
// SEPARATE from shape/orientation:
//  - 'magnify' (default): the world is locked to the frame and only scaled up —
//    every player sees the same field of view, fair and consistent. The
//    arcade-cabinet default.
//  - 'expand': the game's viewport tracks the screen, so a bigger view REVEALS
//    MORE of the world (good for sandbox / cozy / generative games).
// Locking ('magnify') requires reaching into the frame, which we can only do for
// games we HOST (code). A cross-origin linked (URL) game can't be locked, so it
// is ALWAYS 'expand'. That asymmetry is the one thing hosting buys you.
export type FovMode = 'magnify' | 'expand'

/** The effective FOV on a bigger screen (fullscreen / pop-out) — INDEPENDENT of in-page
 *  framing. 'magnify' = scale the game up to fill; 'expand' = let it fill the window as-is.
 *  A linked (URL) game is cross-origin (can't be reached into to magnify) so it's always
 *  'expand'. A hosted 'raw' code game CAN opt into 'magnify' (fov_mode='magnify') — the
 *  fullscreen-only "Fill the screen" lever, which leaves its in-page raw rendering untouched
 *  (in-page never takes the fullscreen branch). Unset → cabinet fills (magnify), raw as-is. */
export function gameFov(game: {
  source_type?: string | null
  fov_mode?: FovMode | null
  intervention_level?: InterventionLevel | null
}): FovMode {
  if (game.source_type === 'url') return 'expand'
  if (game.fov_mode === 'magnify') return 'magnify'
  if (game.fov_mode === 'expand') return 'expand'
  return gameIntervention(game) === 'raw' ? 'expand' : 'magnify'
}

// --- Detection regime (editor-only) ----------------------------------------
// What KIND of layout detection found, surfaced from the player to the EDITOR so it can bake
// type-correct defaults at Serve. Orthogonal to GameType (which collapses fixed+dom for a
// read-only caption). The public player never needs this — it reads the already-baked columns.
//  - 'fluid' reflows to any shape; 'fixed' is an intrinsic-size canvas; 'dom' is a reflowing page.
export type DetectRegime = 'fluid' | 'fixed' | 'dom'

/** The fullscreen default the editor BAKES into fov_mode at Serve. The two fov modes mean ONE
 *  fixed thing each on EVERY game (no per-type inversion — that was the old confusion):
 *    'expand'  = "Fill the screen" — hand the game the whole window; it lays itself out to fill.
 *    'magnify' = "Keep its shape"  — lock it to its built proportions, scale it up as one piece
 *                                    (a differently-shaped screen shows bars on the sides).
 *  This only picks which button STARTS selected so the zero-click case looks right; the creator
 *  can always flip it. Default to Fill — almost every game scales to its container on its own, so
 *  the whole window fills cleanly. Default to Keep only when filling would look wrong:
 *    - a portrait game (Fill would stretch it wide; keep it phone-shaped, pillarboxed on desktop);
 *    - a TRULY RIGID canvas (`fillsContainer === false`) — one that renders at a fixed pixel size
 *      and ignores its container, so handing it the whole window leaves it tiny; Keep scales it up.
 *  A page (dom) game always fills/scrolls. (URL games are forced 'expand' upstream by gameFov.) */
export function defaultFov(regime: DetectRegime, ar: number, fillsContainer = true): FovMode {
  if (regime === 'dom') return 'expand'
  if (isPortraitAR(ar)) return 'magnify'
  if (regime === 'fixed' && !fillsContainer) return 'magnify'
  return 'expand'
}

/** Resolve a detected natural shape into the orientation the probe-free PUBLIC player can read.
 *  Portrait / widescreen resolve to a token; a NON-standard shape (square, 4:3, page-tall) MUST
 *  bake a concrete 'custom' token + frame_w/frame_h, because a raw game's public detectedAR can
 *  only ever resolve to portrait- or landscape-AR — the 'custom' stop (which reads frame_w/frame_h)
 *  is the only detection-free way to land the game's true aspect instead of widescreen-with-bars. */
export function bakeOrientation(
  ar: number,
  w: number,
  h: number,
): { orient: OrientChoice; frame_w?: number; frame_h?: number } {
  if (isPortraitAR(ar)) return { orient: 'portrait' }
  if (isWideAR(ar)) return { orient: 'auto' }
  return { orient: 'custom', frame_w: Math.round(w), frame_h: Math.round(h) }
}

// --- Intervention spectrum -------------------------------------------------
// How much of GameSlop's framing machinery a HOSTED code game opts into:
//  - 'raw' (the DEFAULT now): passthrough — the game frames itself; none of the
//    machinery. GameSlop is a neutral host; new drafts start here.
//  - 'cabinet': full machinery — scale-to-fill ("Fit to screen"), letterbox,
//    world-lock, dpr-shim, zoom-block. The lever a creator pulls when a game shows
//    up too small / doesn't fill the space on its own.
// Granular escape hatches (frame_overrides) relax ONE piece of cabinet machinery
// at a time, for the in-between cases. A cross-origin linked (URL) game can't be
// reached into, so it is ALWAYS effectively 'raw' (the same asymmetry as gameFov).
//
// NB: world-lock is about a GAME'S OWN internal scoring (a bigger view must not
// reveal more and grant an edge INSIDE that game) — NOT about GameSlop's
// leaderboards, which rank engagement and count every game the same regardless.
export type InterventionLevel = 'cabinet' | 'raw'

/** Granular cabinet relaxations. The stored column is a loose comma-list; unknown
 *  tokens are ignored on parse (so a new token can ship before older clients know
 *  it). This union is the single source of truth for the valid token vocabulary. */
export type FrameOverride =
  | 'allow_pinch_zoom'
  | 'own_fullscreen'
  | 'no_world_lock'
  | 'no_letterbox'

const FRAME_OVERRIDES: FrameOverride[] = [
  'allow_pinch_zoom',
  'own_fullscreen',
  'no_world_lock',
  'no_letterbox',
]

/** The effective intervention level. Linked (URL) games are always 'raw' (cross-
 *  origin — we can't reach in to run any machinery); hosted games use their stored
 *  choice, defaulting to 'cabinet'. */
export function gameIntervention(game: {
  source_type?: string | null
  intervention_level?: InterventionLevel | null
}): InterventionLevel {
  if (game.source_type === 'url') return 'raw'
  // New drafts default to 'raw' (DB default). 'cabinet' is the explicit "Fit to screen"
  // lever; NULL = a legacy pre-spectrum row → treat as 'cabinet' (its behaviour then).
  return game.intervention_level === 'raw' ? 'raw' : 'cabinet'
}

/** Parse the stored frame_overrides column into a clean set of known tokens.
 *  Unknown/garbage tokens are dropped (mirrors parseOrientations). A 'raw' game
 *  has all machinery off regardless, so overrides only bite for 'cabinet' games —
 *  the caller decides how to combine; this just reports what the creator declared. */
export function frameOverrides(game: { frame_overrides?: string | null }): Set<FrameOverride> {
  const out = new Set<FrameOverride>()
  if (!game.frame_overrides) return out
  const present = new Set(game.frame_overrides.split(',').map((s) => s.trim()))
  for (const t of FRAME_OVERRIDES) if (present.has(t)) out.add(t)
  return out
}

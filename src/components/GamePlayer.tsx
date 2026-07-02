import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { GameFrame } from './GameFrame'
import { Slopling } from './Slopling'
import {
  PLAYER_SIZE_AR,
  clampAspect,
  frameOverrides,
  gameFov,
  gameIntervention,
  parseOrientations,
  resolveShapeCycle,
  stopLabel,
  type CabinetStop,
  type DetectRegime,
  type GameType,
  type OrientChoice,
  type PlayerSize,
} from '../lib/player'
import type { Game } from '../lib/types'

type Orient = 'portrait' | 'landscape'
type Regime = 'fixed' | 'dom' | 'fluid'

const FLUID_PORTRAIT_AR = 9 / 16
const FLUID_LANDSCAPE_AR = 16 / 9
// Ceiling on a fluid/forced game's LOGICAL viewport width (CSS px). The game's
// world-extent is locked to the in-page frame width and never exceeds this, so
// fullscreen, browser zoom-out, and big monitors only MAGNIFY the same view —
// a game can't reveal more of its map (and out-score in-page players) by going
// fullscreen. This is logical size only; render sharpness is untouched (the game
// still draws its canvas buffer at full devicePixelRatio). ~the desktop in-page
// width, so page and fullscreen show the same view; mostly a backstop since the
// site's own max-width already bounds the in-page frame.
const MAX_LOGICAL_W = 1280
// Canonical SHORT-side logical length (CSS px) for a fluid/forced (Magnify) game.
// The game's logical size is device-INDEPENDENT: long side = MAX_LOGICAL_W (1280),
// short side = this. So landscape = 1280×720, portrait = 720×1280 — identical on a
// phone and a desktop. WHY this matters on mobile: an iframe's inner layout viewport
// is pinned to the iframe ELEMENT's CSS width (its own <meta viewport> is INERT
// inside a nested context), and frameStyle puts box.rw on that element — so locking
// box.rw to a fixed canonical, NOT the phone's ~375px clientWidth, is the only thing
// that stops the game laying out at 375 and rendering tiny in the corner. The box
// then transform-scales the fixed 1280-wide frame down to fit the actual screen.
const LOGICAL_SHORT = 720
// Below this on-screen width (CSS px) a scaled-to-fit DOM/page game is treated as a
// collapsed "sliver" (a tall page reflowed narrow on mobile) and is filled to the
// available width + scrolled instead. Desktop pages scale far wider than this, so
// they keep their current fit-to-box framing.
const MIN_PAGE_W = 320
// Detection probes: two hidden, FIXED-size frames loaded together — one
// landscape-shaped, one portrait-shaped. Comparing their settled canvases tells
// responsive games apart from fixed ones, deterministically and with no
// resizing. Fixed sizes (not the live stage) so the verdict never depends on
// transient layout or a stored natural size.
const PROBE_PORT_W = 360
const PROBE_PORT_H = 640
// The LANDSCAPE probe must be a FIXED size too (not the live container). A framed
// game's layout is driven by the iframe ELEMENT's CSS width, so a container-filled
// probe is only ~343px on a phone → a fluid game lays out there exactly like the
// 360px portrait probe → the canvases match → it's MISREAD as FIXED (frozen, no
// toggle, inconsistent magnification). A fixed 1280×720 probe makes the game use its
// desktop layout on every device, so the regime verdict is the SAME on phone and
// desktop — which is the whole point (games behave on mobile like they do on desktop).
const PROBE_LAND_W = 1280
const PROBE_LAND_H = 720
const MIN_CANVAS = 200 // below this, a "canvas" is treated as decoration → DOM game
// FRAMING V2 (Step 6 inversion). When true, an UNDECLARED non-fluid game's cycle is
// driven by computeVerdictV2: offer the natural shape PLUS widescreen/portrait UNLESS
// the game is high-confidence RIGID (vs V1's "fixed/dom = one locked shape"). Fixes the
// responsive-DOM-mis-locked class (chat-siege/elden-mog). Flip to false = instant revert
// to the V1 default (the old single-auto fallback below stays intact behind this flag).
const FRAMING_V2 = true
const PROBE_STYLE: CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  opacity: 0,
  pointerEvents: 'none',
  border: 0,
  zIndex: 0,
}
// CSS `zoom` is the primary fullscreen magnifier (re-rasterizes → sharp; raises the
// real devicePixelRatio; keeps innerWidth fixed). Engines that don't support `zoom`
// (e.g. Firefox < 126) would SILENTLY IGNORE it and render the game tiny in the
// fullscreen corner — the innerWidth guard wouldn't catch that (it only watches for
// innerWidth *drift*). So feature-detect `zoom` and fall back to transform-scale +
// the dpr-shim when it's absent. (Behavioural divergence — a browser that honours
// `zoom` but changes innerWidth under it — is caught separately by `zoomSafe`.)
const ZOOM_SUPPORTED =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('zoom', '2')

interface SizeMsg {
  cw: number // content extent (min-height neutralized)
  ch: number
  cbw: number // largest canvas BUFFER size (intrinsic resolution); 0 if none
  cbh: number
  cdw: number // that canvas's DISPLAY size in CSS px; 0 if none
  cdh: number
  vw: number // iframe viewport width this was measured at
  vh: number
  dpr?: number // in-iframe devicePixelRatio (post-shim) — verify the boost took
  portrait?: boolean
}

interface Box {
  w: number // cabinet (outer frame) on-screen width
  h: number // cabinet on-screen height
  scale: number // 0 = the iframe fills the box; >0 = render size is transform-scaled
  rw: number // render (pre-scale) width
  rh: number
  iw?: number // inner game on-screen width (letterbox); defaults to w (fills, no bars)
  ih?: number // inner game on-screen height; defaults to h
}

/** A settled measurement from one probe frame. */
interface Rep {
  cbw: number // canvas buffer (intrinsic) size
  cbh: number
  cdw: number // canvas display width (CSS px) — for the V2 distortion guard (disp vs buf aspect)
  cdh: number // canvas display height (CSS px)
  ch: number // content height (CSS px)
  portrait: boolean
}

// A game is a "page with a canvas" (DOM) rather than a "canvas that is the game"
// when its content runs well past the canvas's on-screen box. Measured on the
// LANDSCAPE probe, which renders at the real desktop width so the game uses its
// desktop layout (not a mobile breakpoint). dpr-independent (both CSS px).
const DOM_CONTENT_RATIO = 1.5

/** SHADOW (Step 6 — behind ?gsdebug ONLY; does NOT drive the player yet). The V2
 *  "inversion" verdict. By the HARM ASYMMETRY a wrong "fixed" is fatal (a responsive
 *  game can never reorient) while a wrong "offer toggle" is benign (a fixed game just
 *  shows bars) — so V2 OFFERS both orientations by default and suppresses the 2nd stop
 *  ONLY on a high-confidence RIGID verdict: a canvas that IS the game, with an IDENTICAL
 *  buffer in both probes, rendered at its true aspect (not CSS-stretched). DOM / flex /
 *  SVG / stretched-canvas games — the class V1 mis-locks as "fixed" (e.g. "chat siege")
 *  — all fall through to "offer both". Surfaced next to V1 in the debug overlay so we can
 *  validate on real games before flipping the policy. Pure fn of the two probe reports. */
interface VerdictV2 {
  offer: 'one' | 'two' // 'two' = offer widescreen + portrait (the inverted default)
  rigid: boolean // high-confidence single fixed shape (the ONLY thing that locks to 'one')
  distorting: boolean // canvas CSS-stretched off its buffer aspect (fill-responsive or distortion)
  naturalAR: number // best-effort genuine aspect (w/h)
  note: string // short human reason for the overlay
}
function computeVerdictV2(land: Rep | null, port: Rep | null): VerdictV2 {
  const ref = land ?? port
  if (!ref) {
    return { offer: 'two', rigid: false, distorting: false, naturalAR: FLUID_LANDSCAPE_AR, note: 'no report → both' }
  }
  const landCanvas = !!land && land.cbw >= MIN_CANVAS && land.cbh >= MIN_CANVAS
  const portCanvas = !!port && port.cbw >= MIN_CANVAS && port.cbh >= MIN_CANVAS
  const refCanvas = land ? landCanvas : portCanvas
  // Canvas DISPLAY aspect vs BUFFER aspect: >5% apart = the canvas is CSS-stretched
  // (fill-responsive or distorting), NOT rendered 1:1 — so it is NOT a rigid fixed game.
  const stretched = (r: Rep | null): boolean => {
    if (!r || r.cbw < MIN_CANVAS || r.cbh < MIN_CANVAS || r.cdw <= 0 || r.cdh <= 0) return false
    const buf = r.cbw / r.cbh
    const disp = r.cdw / r.cdh
    return Math.abs(disp - buf) / buf > 0.05
  }
  const distorting = stretched(land) || stretched(port)
  // A page (dom) game: content runs past the canvas's display box, or there's no canvas.
  const isPage = !refCanvas || (ref.cdh > 0 && ref.ch > ref.cdh * DOM_CONTENT_RATIO)

  let rigid = false
  let naturalAR = FLUID_LANDSCAPE_AR
  if (!isPage && landCanvas && portCanvas) {
    const big = Math.max(land!.cbw, port!.cbw, land!.cbh, port!.cbh)
    const bufferChanged =
      Math.abs(land!.cbw - port!.cbw) > big * 0.12 ||
      Math.abs(land!.cbh - port!.cbh) > big * 0.12 ||
      (land!.cbw / land!.cbh >= 1) !== (port!.cbw / port!.cbh >= 1)
    naturalAR = land!.cbw / land!.cbh
    // RIGID only when the canvas is the game in BOTH probes, its buffer didn't respond to
    // the container, AND it isn't stretched. Everything else stays reshapeable.
    rigid = !bufferChanged && !distorting
  } else if (!isPage && refCanvas) {
    // A canvas in only ONE orientation is ambiguous (may hide in the other) → offer both.
    naturalAR = (landCanvas ? land! : port!).cbw / (landCanvas ? land! : port!).cbh
  } else if (ref.ch > 1) {
    naturalAR = MAX_LOGICAL_W / ref.ch
  }

  const offer: 'one' | 'two' = rigid ? 'one' : 'two'
  const note = rigid
    ? `rigid canvas ${naturalAR.toFixed(2)} → 1`
    : isPage
      ? 'page/dom → both'
      : distorting
        ? 'canvas stretched → both'
        : refCanvas
          ? 'responsive/ambiguous canvas → both'
          : 'no canvas → both'
  return { offer, rigid, distorting, naturalAR, note }
}

/**
 * Three regimes, decided once, deterministically:
 *  - FIXED: a canvas whose buffer is the same in any container (e.g. width="1280"
 *    + CSS stretch). Framed to its intrinsic size; no toggle.
 *  - DOM: reflowing HTML around a small/no canvas. Frame imposes a width, the
 *    measured content height fits with no scroll; orientation toggle.
 *  - FLUID: a canvas whose buffer changes with the container (truly responsive,
 *    including discrete landscape/portrait games). Rendered at a FIXED logical
 *    size locked to the in-page frame, then scaled to fit — so fullscreen/zoom
 *    only magnify the same view (a fluid game can't reveal more world by going
 *    fullscreen); orientation toggle.
 *
 * Detection renders the game twice at once — the real frame at 16:9 (landscape)
 * and a hidden portrait probe — then waits for BOTH to settle and compares:
 *   no real canvas in either        → DOM
 *   canvas differs between the two   → FLUID (it adapts to its container)
 *   canvas identical in both         → FIXED (it ignores its container)
 * This never depends on a stored natural size, so a fresh upload and a
 * previously-measured copy of the same game always classify the same way.
 */
export interface GamePlayerHandle {
  /** Snapshot the largest canvas as a webp data URL (null if uncapturable — no
   *  canvas, a tainted canvas, or a blank encode). The draft workspace uses this
   *  to set a thumbnail from a gameplay moment. */
  capture: () => Promise<string | null>
}

interface GamePlayerProps {
  game: Game
  sizeMode: PlayerSize
  canPlay?: boolean
  onMeasure?: (w: number, h: number) => void
  /** Fires only on a DELIBERATE user shape toggle (not the auto-detect on load),
   *  so the editor can keep its declared-shape set in sync. */
  onToggleOrient?: (shape: OrientChoice) => void
  /** Reports what auto-detection found: a friendly shape label, the game's TRUE natural
   *  aspect ratio (w/h), its TYPE (responsive / fixed / linked), and — once the regime has
   *  settled — a `shape` payload with the detection regime + natural pixel size. The editor
   *  uses the AR for the Auto shape word + which chips to offer, the type for a read-only
   *  caption, and `shape` to bake type-correct defaults at Serve (the probe-free public player
   *  can't detect, so the editor freezes the result into stored columns). `shape` is omitted
   *  on the provisional pre-settle report (a URL game, or a raw game still detecting). */
  onDetect?: (
    label: string,
    detectedAR: number,
    gameType: GameType,
    shape?: { regime: DetectRegime; naturalW: number; naturalH: number; fillsContainer: boolean },
  ) => void
  /** EDITOR-ONLY: run shape detection even for a RAW game — purely to learn its natural
   *  orientation + type (for the editor's Auto default and the "Fill" hint) WITHOUT changing
   *  the raw render (recompute returns on `passthrough` before any regime/letterbox logic).
   *  The public players never pass this, so raw stays detection-free (instant) for viewers. */
  detectShape?: boolean
  /** The /play theater route: size the game to the whole browser window (reusing
   *  the fullscreen sizing + zoom-fairness lock) WITHOUT entering the fullscreen
   *  API. The page chrome is full-window; the fullscreen button still works on
   *  top of it. */
  fillViewport?: boolean
  /** Seed the orientation cycle's STARTING stop (instead of the first cycle stop) — used
   *  by the /play theater so a pop-out inherits whatever shape was toggled on the page it
   *  came from (carried via the `?shape=` URL param). Falls back to the first stop if the
   *  key isn't in this game's resolved cycle. On a coarse pointer the device-orientation
   *  flip still overrides it (a phone shows the shape it's held in). */
  initialShape?: OrientChoice
  /** Fires with the current cycle stop's key whenever it changes, so an EXTERNAL pop-out
   *  link (the editor's "Open in new tab") can tag its URL with the live shape, matching
   *  the on-frame pop-out button. Pass a stable callback (e.g. a state setter). */
  onShapeChange?: (key: OrientChoice) => void
  /** EDITOR-ONLY (GameSlop Studio): capture runtime/console errors from the REAL frame
   *  (not the probes) and forward them to the parent. Off by default. */
  errorBeacon?: boolean
  /** Override the pop-out target. Undefined → the served game's `/play/<slug>`. An explicit
   *  string (e.g. Studio's `/play-studio` scratch theater) is used instead; explicit `null`
   *  hides the pop-out button (a synthetic game with no slug). The pop-out opens a resizable
   *  WINDOW (plain click); ctrl/middle-click still opens a tab. */
  popoutHref?: string | null
  /** EDITOR/WORKSPACE (GameSlop Studio): size the in-page game to its CONTAINER's real box
   *  (the `.play-area`'s clientWidth × clientHeight) instead of the main-site cap of 0.8·window
   *  height. In a fixed-height workspace panel this fills the panel maximally — a widescreen game
   *  no longer overflows/clips. A ResizeObserver re-fits when the panel resizes (e.g. the console
   *  collapses). Off by default → the arcade/site sizing is untouched. */
  fitContainer?: boolean
}

export const GamePlayer = forwardRef<GamePlayerHandle, GamePlayerProps>(function GamePlayer(
  { game, sizeMode, canPlay = true, onMeasure, onToggleOrient, onDetect, detectShape = false, fillViewport = false, initialShape, onShapeChange, errorBeacon = false, popoutHref, fitContainer = false },
  ref,
) {
  const stageRef = useRef<HTMLDivElement>(null)
  const availRef = useRef<HTMLDivElement>(null)
  const isCode = game.source_type === 'code' && !!game.code
  // A linked (URL) game is cross-origin: we can't reach into it to lock its world,
  // so it's ALWAYS Expand (fills whatever box we give it). It still participates in
  // the orientation system — in-page we hand it an aspect box for the chosen
  // orientation and let it fill that; expanded (theater/fullscreen) it tracks the
  // whole window. No detection probes run for it (the detection effect is code-only).
  const isUrl = game.source_type === 'url' && !!game.external_url
  // Intervention: a 'raw' code game is PASSTHROUGH — framed exactly like a linked
  // (URL) game (fills the box, no detection / letterbox / world-lock) with the
  // sandbox shims off; granular frame_overrides relax individual cabinet pieces.
  // (URL games are inherently raw.) worldLock/allowPinch MUST mirror the buildGameDoc
  // opts in GameFrame so the in-frame shims and these parent messages agree.
  const rawCode = isCode && gameIntervention(game) === 'raw'
  const passthrough = isUrl || rawCode
  const ov = frameOverrides(game)
  const worldLock = !passthrough && !ov.has('no_world_lock')
  const allowPinch = rawCode || ov.has('allow_pinch_zoom')
  // The creator's published default (overrides the game's intrinsic guess).
  const creatorOrient: Orient | null =
    game.best_orientation === 'portrait' || game.best_orientation === 'landscape'
      ? game.best_orientation
      : null

  // The creator's declared shape set (the "Display" cabinet cycle). We ALWAYS run
  // detection for code games now — it's device-INDEPENDENT since the fixed-size
  // probes (Phase 2.1) — so we learn the game's true nature: RESPONSIVE (fluid →
  // fills any cabinet) vs FIXED/PAGE (one natural shape → letterboxed inside the
  // cabinet), plus its natural aspect. The declared shapes then choose the CABINET;
  // they do NOT change the regime. Legacy rows (no column) detect + keep old behaviour.
  const orientChoices = parseOrientations(game.orientations)
  // Raw games skip detection (regime 'fixed', instant render) — EXCEPT in the editor
  // (detectShape), where we DO run the probes to learn shape/orientation, so regime starts
  // null there to mount them. The raw RENDER is unaffected (recompute returns on passthrough).
  const initialRegime: Regime | null = !isCode || (rawCode && !detectShape) ? 'fixed' : null

  const [nat, setNat] = useState<{ w: number; h: number } | null>(() =>
    game.natural_width && game.natural_height
      ? { w: game.natural_width, h: game.natural_height }
      : null,
  )
  const [contentH, setContentH] = useState<number | null>(null)
  const [regime, setRegime] = useState<Regime | null>(initialRegime)
  const [defaultPortrait, setDefaultPortrait] = useState(false)
  // A viewer's chosen shape is SESSION-only (not persisted), so every fresh load —
  // for any viewer, and the creator's own editor — starts at the creator's first
  // declared shape. The stored declaration is authoritative.
  const [shapeKey, setShapeKey] = useState<OrientChoice | null>(initialShape ?? null)

  const [box, setBox] = useState<Box | null>(null)
  const [isFs, setIsFs] = useState(false)
  const [pseudoFs, setPseudoFs] = useState(false)
  const [ready, setReady] = useState(!isCode || rawCode)
  // We magnify with CSS `zoom` (sharper: re-rasterizes canvas AND DOM/text, raises
  // devicePixelRatio, keeps innerWidth = rw). If a browser changes innerWidth under
  // zoom (would break the world-extent / fairness lock), the in-iframe size report
  // trips this false and we fall back to transform-scale + the dpr-shim.
  const [zoomSafe, setZoomSafe] = useState(true)
  // TEMP on-device diagnostic: add ?gsdebug to the URL to overlay the real numbers
  // (the game's reported innerWidth/canvas + our box/scale + zoom-vs-transform) so we
  // can see what a game actually does on a real PHONE — the preview can't reproduce
  // mobile's transform/touch path. Remove once the magnification work is settled.
  const debug = typeof window !== 'undefined' && window.location.search.includes('gsdebug')
  const [dbgGame, setDbgGame] = useState<{ vw: number; vh: number; cbw: number; cbh: number; dpr: number } | null>(null)
  // V2 verdict (Step 6 inversion) — drives the undeclared-game cycle when FRAMING_V2.
  const [verdict, setVerdict] = useState<VerdictV2 | null>(null)
  // SHADOW V2 verdict (Step 6) — the same verdict + V1's regime, shown in ?gsdebug.
  const [dbgV2, setDbgV2] = useState<(VerdictV2 & { v1: Regime }) | null>(null)
  // Touch devices use the transform magnify path (not CSS zoom). Defined up here so
  // BOTH the renderer (useZoom) and the dpr-shim multiplier use the SAME decision —
  // otherwise the shim thinks it's the zoom path (mobile Safari supports `zoom`) and
  // leaks the raw native dpr to the game, which over-magnifies dpr-coupled games.
  const coarsePointer =
    typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

  // Pillar 3 — device-flip. `deviceP` = the PHYSICAL device orientation (is it portrait?),
  // tracked on TOUCH devices via a DISCRETE matchMedia listener below — NOT resize, so the
  // mobile URL-bar hide/show never trips it. `rotateHint` shows a brief nudge when a
  // single-orientation game can't match the way the phone is being held.
  const [deviceP, setDeviceP] = useState(
    () => coarsePointer && typeof matchMedia !== 'undefined' && matchMedia('(orientation: portrait)').matches,
  )
  const [rotateHint, setRotateHint] = useState(false)

  // `expanded` drives the FILL-THE-WINDOW sizing path + the zoom-fairness lock.
  // Real fullscreen, the pseudo-fullscreen overlay, AND the /play theater
  // (fillViewport) all want that path. `fsActive` is the narrower "we're actually
  // in a fullscreen overlay" check, used only for the button/orient CHROME so the
  // theater (full-window but not fullscreen) still shows Fullscreen + Orient.
  const expanded = isFs || pseudoFs || fillViewport
  const fsActive = isFs || pseudoFs
  // The game's natural aspect — used for the 'auto' shape AND as the inner size
  // when letterboxing a fixed/page game inside a non-matching cabinet.
  // When the creator has EXPLICITLY declared concrete shapes (Widescreen and/or
  // Portrait) alongside Auto, the Auto stop must not duplicate one of them. The
  // editor's live "portrait" guess (defaultPortrait, seeded ONLY while detection
  // probes run — i.e. the editor; a DOM page shipping `width=device-width` trips it)
  // would otherwise make Auto resolve to 9:16, identical to an explicit Portrait
  // stop, so resolveShapeCycle's same-aspect dedup collapses the cycle to one stop
  // and HIDES the toggle. In that case resolve Auto the way the probe-free PUBLIC
  // player will (landscape — defaultPortrait is never seeded there), so the editor
  // preview matches the served result. A baked portrait best_orientation
  // (creatorOrient) still wins; a lone-Auto game keeps the zero-config guess. This
  // only changes contexts where defaultPortrait can be true (detection ran), so the
  // probe-free public player for a declared game is byte-identical.
  const declaredExplicitShape =
    orientChoices.includes('auto') &&
    (orientChoices.includes('widescreen') || orientChoices.includes('portrait'))
  const defPortrait = creatorOrient
    ? creatorOrient === 'portrait'
    : declaredExplicitShape
      ? false
      : defaultPortrait
  const detectedAR: number = passthrough
    ? // Orientation is INDEPENDENT of framing: a passthrough (raw/url) game's Auto follows
      // the creator's declared orientation, not a hardcoded landscape (fixes the Fit-flips-
      // Auto confusion). Undeclared raw games still default landscape until detection runs.
      defPortrait
      ? FLUID_PORTRAIT_AR
      : FLUID_LANDSCAPE_AR
    : regime === 'fluid'
      ? defPortrait
        ? FLUID_PORTRAIT_AR
        : FLUID_LANDSCAPE_AR
      : regime === 'fixed' && nat
        ? nat.w / nat.h
        : regime === 'dom' && contentH
          ? MAX_LOGICAL_W / contentH
          : FLUID_LANDSCAPE_AR
  const customAR = clampAspect((game.frame_w ?? 16) / (game.frame_h ?? 9))

  // The de-duped list of cabinet shapes the player cycles through. Declared games
  // drive it from `orientations`; legacy rows (no column) keep the old behaviour —
  // a 2-way toggle for responsive (fluid) games, a single natural shape otherwise.
  const cycle: CabinetStop[] =
    orientChoices.length > 0
      ? resolveShapeCycle(orientChoices, { detectedAR, customAR })
      : regime === 'fluid'
        ? defPortrait
          ? [
              { key: 'portrait', ar: FLUID_PORTRAIT_AR },
              { key: 'widescreen', ar: FLUID_LANDSCAPE_AR },
            ]
          : [
              { key: 'widescreen', ar: FLUID_LANDSCAPE_AR },
              { key: 'portrait', ar: FLUID_PORTRAIT_AR },
            ]
        : FRAMING_V2 && verdict && !verdict.rigid
          ? // INVERSION: a non-rigid fixed/page game CAN still be reshaped — offer its
            // natural shape (auto, fills no bars) plus widescreen/portrait (letterboxed in
            // the non-natural ones). Only a high-confidence RIGID game stays one shape.
            // resolveShapeCycle dedups, so a game whose natural IS widescreen/portrait just
            // gets a clean 2-stop. Declared games never reach here (handled above).
            resolveShapeCycle(['auto', 'widescreen', 'portrait'], { detectedAR, customAR })
          : [{ key: 'auto', ar: detectedAR }]
  // This viewer's chosen stop → else the first stop of the resolved cycle.
  const effectiveStop: CabinetStop =
    cycle.find((s) => s.key === shapeKey) ?? cycle[0] ?? { key: 'auto', ar: detectedAR }
  const cabAR = effectiveStop.ar
  // Cabinet matches the game's natural shape → fill it, no bars. Otherwise a
  // fixed/page game is letterboxed inside it (responsive games always fill).
  const isAutoShape = Math.abs(cabAR - detectedAR) < 0.01
  // Report the live stop so an EXTERNAL pop-out link (the editor's "Open in new tab") can carry
  // the same `?shape=` the on-frame pop-out button does. Caller passes a stable callback.
  useEffect(() => {
    onShapeChange?.(effectiveStop.key)
  }, [effectiveStop.key, onShapeChange])

  // --- Pillar 3: device-flip (touch devices only) ---------------------------
  // Snap to the cabinet stop matching how the phone is held — on ROTATION and on ENTERING an
  // expanded mode. NOT on mount: the game now ADAPTS to whatever box it's in (raw px-width
  // frameStyle below), so the creator's default stands until you actually rotate / go
  // fullscreen — for any game with 2+ stops (Magnify included). Idempotent (no-op if already
  // matching) → strict-mode-safe, and it never fights a manual toggle. The cycle lives in a
  // ref so the listeners don't re-bind every render. Desktop (fine pointer) is untouched.
  const cycleRef = useRef(cycle)
  cycleRef.current = cycle
  const flipTo = useCallback((portrait: boolean) => {
    const cyc = cycleRef.current
    if (cyc.length < 2) return
    setShapeKey((prev) => {
      const cur = cyc.find((s) => s.key === prev)
      if (cur && (portrait ? cur.ar < 1 : cur.ar >= 1)) return prev // already matches device
      const target = cyc.find((s) => (portrait ? s.ar < 1 : s.ar >= 1))
      return target ? target.key : prev
    })
  }, [])
  // Track physical rotation DISCRETELY (matchMedia orientation fires only on a real
  // landscape↔portrait flip — never the URL-bar scroll-resize); update deviceP for the hint
  // and FLIP on the rotation EVENT only (never on mount). Belt-and-braces with
  // window.orientationchange (older mobile Safari is unreliable about matchMedia 'change').
  useEffect(() => {
    if (!coarsePointer || typeof matchMedia === 'undefined') return
    const mq = matchMedia('(orientation: portrait)')
    setDeviceP(mq.matches)
    const onRotate = () => {
      setDeviceP(mq.matches)
      flipTo(mq.matches)
    }
    mq.addEventListener('change', onRotate)
    window.addEventListener('orientationchange', onRotate)
    return () => {
      mq.removeEventListener('change', onRotate)
      window.removeEventListener('orientationchange', onRotate)
    }
  }, [coarsePointer, flipTo])
  // Entering an expanded mode (fullscreen / theater) → match the device NOW, reading the
  // LIVE orientation. Early-returns while in-page, so it never fires on the initial mount.
  useEffect(() => {
    if (!coarsePointer || !expanded) return
    flipTo(typeof matchMedia !== 'undefined' && matchMedia('(orientation: portrait)').matches)
  }, [coarsePointer, expanded, flipTo])
  // EXPANDED on a phone but the current shape can't match how it's held (no stop to
  // flip to) → a brief, unobtrusive nudge to rotate. Auto-dismisses.
  const deviceMismatch =
    coarsePointer && expanded && (deviceP ? effectiveStop.ar >= 1 : effectiveStop.ar < 1)
  useEffect(() => {
    if (!deviceMismatch) {
      setRotateHint(false)
      return
    }
    setRotateHint(true)
    const t = setTimeout(() => setRotateHint(false), 4000)
    return () => clearTimeout(t)
  }, [deviceMismatch])

  const readyRef = useRef(!isCode || rawCode)
  const regimeRef = useRef<Regime | null>(initialRegime)
  // Does the game's canvas DISPLAY size track its container? (cdw/cdh changed between the wide and
  // narrow probes ⇒ its own CSS scales it to fill whatever window it's handed.) Drives the Serve
  // default: a fixed canvas that DOESN'T track is truly rigid (Fill would leave it tiny → default
  // Keep). Only meaningful for 'fixed'; left true otherwise. Set in finishDecide, read in onDetect.
  const fillsContainerRef = useRef(true)
  const natMeasuredRef = useRef(nat)
  const hMeasuredRef = useRef<number | null>(null)
  // Detection state: the two frames' settled reports, and their iframe elements
  // (so postMessage e.source can be matched to "real" vs "portrait probe").
  const probeDataRef = useRef<{ land: Rep | null; port: Rep | null }>({ land: null, port: null })
  const realFrameRef = useRef<HTMLIFrameElement | null>(null)
  // Expose a one-shot frame capture to the draft workspace: ask the real frame to
  // snapshot its largest canvas (handler in src/lib/sandbox.ts) and resolve with the
  // webp data URL (null if there's no canvas / it's tainted / it times out).
  useImperativeHandle(
    ref,
    () => ({
      capture: () =>
        new Promise<string | null>((resolve) => {
          const win = realFrameRef.current?.contentWindow
          if (!win) return resolve(null)
          let done = false
          const onMsg = (e: MessageEvent) => {
            const d = e.data as { __gameslop_thumb?: string | null } | null
            if (!d || !('__gameslop_thumb' in d) || (e.source && e.source !== win)) return
            done = true
            window.removeEventListener('message', onMsg)
            resolve(d.__gameslop_thumb ?? null)
          }
          window.addEventListener('message', onMsg)
          win.postMessage({ __gameslop_capture: 1 }, '*')
          window.setTimeout(() => {
            if (done) return
            window.removeEventListener('message', onMsg)
            resolve(null)
          }, 1500)
        }),
    }),
    [],
  )
  const landProbeRef = useRef<HTMLIFrameElement | null>(null)
  const portProbeRef = useRef<HTMLIFrameElement | null>(null)
  const onMeasureRef = useRef(onMeasure)
  useEffect(() => {
    onMeasureRef.current = onMeasure
  }, [onMeasure])
  const onDetectRef = useRef(onDetect)
  useEffect(() => {
    onDetectRef.current = onDetect
  }, [onDetect])

  useEffect(() => {
    if (!isCode || (rawCode && !detectShape)) return
    let settle: ReturnType<typeof setTimeout> | undefined
    let decideT: ReturnType<typeof setTimeout> | undefined

    const reveal = () => {
      if (readyRef.current) return
      readyRef.current = true
      setReady(true)
    }
    const arm = () => {
      if (readyRef.current) return
      clearTimeout(settle)
      settle = setTimeout(reveal, 350)
    }

    // Decide the regime from whatever the two frames have settled to.
    const finishDecide = () => {
      if (regimeRef.current != null) return
      const { land, port } = probeDataRef.current
      const landCanvas = !!land && land.cbw >= MIN_CANVAS && land.cbh >= MIN_CANVAS
      const portCanvas = !!port && port.cbw >= MIN_CANVAS && port.cbh >= MIN_CANVAS
      // The landscape probe renders at the real desktop width, so it reflects the
      // game's actual layout — use it as the source of truth for DOM-vs-canvas.
      const ref = land ?? port
      const refCanvas = land ? landCanvas : portCanvas
      const setFixed = (c: Rep) => {
        natMeasuredRef.current = { w: c.cbw, h: c.cbh }
        setNat({ w: c.cbw, h: c.cbh })
        // A fixed canvas's natural orientation IS its shape — so a passthrough (raw) fixed game's
        // Auto resolves to its real aspect, not a hardcoded landscape. Without this a portrait
        // fixed canvas (e.g. a 9:16 dodger) framed Auto=widescreen and sat centered with bars.
        setDefaultPortrait(c.cbh > c.cbw)
        onMeasureRef.current?.(c.cbw, c.cbh)
      }
      // A page (dom) game's frame shape is its content HEIGHT at the canonical width.
      // Seed it from the landscape probe (rendered at 1280) so the frame is
      // device-independent from the first paint — never the narrow phone-width reflow
      // — and set the default orientation from the probe's viewport hint.
      const seedDom = () => {
        const ch = land?.ch ?? port?.ch ?? 0
        // Default to portrait only when the page's content is genuinely TALLER than the
        // canonical width — NOT from the width=device-width viewport flag, which nearly
        // every game ships, so it wrongly biased WIDE pages to portrait (e.g. Arcane1:
        // editor preview rendered portrait while the card / serve / public player all read
        // widescreen). This matches the reported naturalAR (MAX_LOGICAL_W / contentH) and
        // the served result — the same trap the fluid branch above already sidesteps.
        setDefaultPortrait(ch > MAX_LOGICAL_W)
        if (ch > 1) {
          hMeasuredRef.current = ch
          setContentH(ch)
        }
      }

      let r: Regime
      if (!ref) {
        r = 'fixed' // nothing reported — safest default
      } else if (!refCanvas) {
        r = 'dom' // no real canvas → reflowing HTML page
        seedDom()
      } else if (ref.cdh > 0 && ref.ch > ref.cdh * DOM_CONTENT_RATIO) {
        r = 'dom' // meaningful content beyond the canvas → page with a canvas
        seedDom()
      } else if (landCanvas && portCanvas) {
        // Canvas IS the game in both orientations. Did its intrinsic resolution
        // change with the container? If so it's truly responsive (fluid).
        const arL = land!.cbw / land!.cbh
        const arP = port!.cbw / port!.cbh
        const big = Math.max(land!.cbw, port!.cbw, land!.cbh, port!.cbh)
        const changed =
          Math.abs(land!.cbw - port!.cbw) > big * 0.12 ||
          Math.abs(land!.cbh - port!.cbh) > big * 0.12 ||
          (arL >= 1) !== (arP >= 1)
        if (changed) {
          r = 'fluid'
          // A fluid game fills whatever container it's given, so the PORTRAIT
          // probe is always portrait (arP < 1) — useless as a signal. Base the
          // default purely on SHAPE: portrait only if the canvas stays taller
          // than wide even in the LANDSCAPE probe (genuinely portrait). We do
          // NOT use the width=device-width viewport flag — nearly every game
          // ships it, so it wrongly biased widescreen games to portrait.
          setDefaultPortrait(arL < 1)
        } else {
          r = 'fixed' // same canvas regardless of container
          setFixed(land!)
          // Buffer is fixed, but does the DISPLAYED canvas track the container? If its rendered
          // size (cdw/cdh) changed a lot between the wide (1280) and narrow (360) probes, its own
          // CSS scales it to fill any window → handing it the whole screen fills (default Fill).
          // If the rendered size barely moved, it's a truly rigid native-pixel canvas → Fill would
          // leave it tiny, so it should default to Keep (scaled up). Bias ambiguity toward Fill.
          const bigDisp = Math.max(land!.cdw, port!.cdw, land!.cdh, port!.cdh, 1)
          fillsContainerRef.current =
            Math.abs(land!.cdw - port!.cdw) > bigDisp * 0.15 ||
            Math.abs(land!.cdh - port!.cdh) > bigDisp * 0.15
        }
      } else {
        r = 'fixed' // canvas in only one orientation → frame to it
        const c = (landCanvas ? land : port)!
        setFixed(c)
        // One probe only — infer from rendered-vs-buffer: a canvas displayed at ~its buffer size is
        // rigid (Fill → tiny → default Keep); anything visibly larger has been CSS-scaled to fill.
        fillsContainerRef.current = !(c.cdw > 0 && c.cdw <= c.cbw * 1.1)
      }
      regimeRef.current = r
      setRegime(r)
      // V2 inversion verdict — drives the undeclared-game cycle (FRAMING_V2) and feeds the
      // ?gsdebug overlay. Computed from the same settled probe reports as the regime.
      const v2 = computeVerdictV2(land, port)
      setVerdict(v2)
      if (debug) setDbgV2({ ...v2, v1: r })
    }

    const scheduleDecide = () => {
      const haveBoth = probeDataRef.current.land && probeDataRef.current.port
      clearTimeout(decideT)
      // Once both frames have reported, give them a beat to settle, then decide.
      // If only one has reported, wait longer in case the other is still loading.
      decideT = setTimeout(finishDecide, haveBoth ? 300 : 900)
    }

    const onMsg = (e: MessageEvent) => {
      const s = (e.data as { __gameslop_size?: SizeMsg } | null)?.__gameslop_size
      if (!s || typeof s.cw !== 'number' || typeof s.ch !== 'number' || s.ch <= 0) return

      // ---- Detection: collect settled reports from both probe frames ----
      if (regimeRef.current == null) {
        if (!s.vw || s.vw <= 0) return // ignore pre-layout (innerWidth 0) noise
        const slot =
          e.source && e.source === landProbeRef.current?.contentWindow
            ? 'land'
            : e.source === portProbeRef.current?.contentWindow
              ? 'port'
              : null
        if (!slot) return
        const rep: Rep = {
          cbw: s.cbw || 0,
          cbh: s.cbh || 0,
          cdw: s.cdw || 0,
          cdh: s.cdh || 0,
          ch: s.ch,
          portrait: !!s.portrait,
        }
        const prev = probeDataRef.current[slot]
        probeDataRef.current[slot] = rep
        const changed =
          !prev ||
          prev.cbw !== rep.cbw ||
          prev.cbh !== rep.cbh ||
          Math.abs(prev.ch - rep.ch) >= 4
        // Reschedule only when the picture actually changed (so the game's steady
        // re-reports at 1.2s/2.5s don't keep pushing the decision back), but do
        // schedule the first time we have both frames.
        if (changed || (!decideT && probeDataRef.current.land && probeDataRef.current.port)) {
          scheduleDecide()
        }
        return
      }

      // ---- Per-regime: only the real (visible) frame drives sizing now ----
      if (e.source && e.source !== realFrameRef.current?.contentWindow) return
      if (debug) setDbgGame({ vw: s.vw, vh: s.vh, cbw: s.cbw, cbh: s.cbh, dpr: s.dpr ?? 0 })
      // Fairness guard for the CSS-zoom magnification: under `zoom` the game's
      // innerWidth must stay = the iframe's CSS width (box.rw). If this browser
      // instead changes innerWidth under zoom (would let a fluid game gain/lose
      // world), drop zoom for good and fall back to transform-scale + the dpr-shim,
      // so fairness can't break on that engine. Generous band so a scrollbar can't
      // false-trip it; a zoom-factor innerWidth change is far outside it.
      if (zoomSafeRef.current) {
        const gb = boxRef.current
        if (gb && gb.scale > 1 && gb.rw > 1 && s.vw > 0 && (s.vw < gb.rw * 0.75 || s.vw > gb.rw * 1.25)) {
          zoomSafeRef.current = false
          setZoomSafe(false)
        }
      }
      const reg = regimeRef.current
      if (reg === 'fluid') {
        arm() // nothing to measure — it fills the orientation frame
        return
      }
      if (reg === 'dom') {
        const prev = hMeasuredRef.current
        if (prev == null || Math.abs(prev - s.ch) >= 2) {
          hMeasuredRef.current = s.ch
          setContentH(s.ch)
          arm()
        } else if (!readyRef.current && settle === undefined) {
          arm()
        }
        return
      }
      // fixed — frame to the canvas's intrinsic resolution
      if (readyRef.current) return
      const cw = s.cbw || s.cw
      const ch = s.cbh || s.ch
      const prev = natMeasuredRef.current
      if (!prev || Math.abs(prev.w - cw) >= 2 || Math.abs(prev.h - ch) >= 2) {
        natMeasuredRef.current = { w: cw, h: ch }
        setNat({ w: cw, h: ch })
        onMeasureRef.current?.(cw, ch)
        arm()
      } else if (settle === undefined) {
        arm()
      }
    }

    window.addEventListener('message', onMsg)
    // Backstop: if the frames never settle, decide with what we have and reveal.
    const cap = setTimeout(() => {
      finishDecide()
      reveal()
    }, 3000)

    return () => {
      window.removeEventListener('message', onMsg)
      clearTimeout(settle)
      clearTimeout(decideT)
      clearTimeout(cap)
    }
  }, [isCode])

  // A fluid/forced game's logical size is locked the first time we measure it
  // (per orientation / forced mode) and never recomputed — so browser zoom and
  // window resize can only SCALE the same fixed world, never reveal more or less
  // of it. Keyed so the orientation toggle (and editor mode switches) re-lock.
  const refLockRef = useRef<Map<string, number>>(new Map())
  const lockViewSentRef = useRef(false)
  // Live mirrors for the message handler (defined in a [isCode]-only effect, so it
  // can't close over `box`/`zoomSafe` directly): the current box and whether zoom
  // is still trusted on this engine.
  const boxRef = useRef<Box | null>(null)
  const zoomSafeRef = useRef(true)

  const recompute = useCallback(() => {
    const avail = availRef.current
    if (!avail) return
    const availW = expanded ? window.innerWidth : avail.clientWidth || window.innerWidth
    // In-page height cap: the main site scrolls, so the player caps at 0.8·window. A workspace
    // panel (Studio, fitContainer) has a FIXED height, so fill the panel's real box instead —
    // a widescreen game then uses the whole panel rather than overflowing an 80vh envelope.
    const maxH = expanded
      ? window.innerHeight
      : fitContainer && avail.clientHeight
        ? avail.clientHeight
        : Math.round(window.innerHeight * 0.8)

    // Browser zoom-OUT inflates the CSS-pixel viewport (window.innerWidth/Height
    // grow) while dropping devicePixelRatio below 1. Our upscale cap is a CSS-px
    // scale, so a fixed cap of 3 leaves the game pillar/letter-boxed in fullscreen
    // when the page is zoomed out — it would need a CSS scale > 3 to reach the
    // same PHYSICAL screen edges, and the canvas buffer is drawn at the shrunken
    // dpr. Cap the DEVICE-pixel upscale at 3 instead (3 / dpr in CSS terms) so the
    // game always max-fills the physical screen at full resolution regardless of
    // the page's zoom. Only ever relax, never tighten, vs the in-page cap, so
    // zoom-in / Retina behaviour is untouched. Fullscreen only; zoom fires resize,
    // so this recomputes whenever the zoom changes.
    const dpr = window.devicePixelRatio || 1
    const upCap = expanded ? Math.max(3, 3 / dpr) : 3

    // The on-screen box that fits the available space at aspect `ar`.
    const fitBox = (av: number, mh: number, ar: number) => {
      let w = av
      let h = w / ar
      if (h > mh) {
        h = mh
        w = h * ar
      }
      return { w, h }
    }
    // Render at a FIXED logical size (rw×rh) and CSS-scale it into the on-screen
    // box — the container changes magnification, never the game's logical size.
    // FULLSCREEN ONLY: bound the magnify scale by the device-pixel cap (the same
    // envelope letterbox() already uses), so a dpr-coupled game (one that reads
    // devicePixelRatio to size its world) can't runaway-zoom when CSS-`zoom` raises
    // the real dpr on a big screen. In-page (never `expanded`) stays uncapped, so the
    // raw invariants — a fixed canvas scaling to its box, a tall page's sliver rule —
    // are untouched. When the cap doesn't bind, the box still fills the space exactly
    // as before (scale = w/rw → box = w×h).
    const scaledTo = (ar: number, rw: number, rh: number) => {
      const { w } = fitBox(availW, maxH, ar)
      const fit = w / rw
      const scale = expanded ? Math.min(fit, upCap) : fit
      setBox({
        w: Math.round(rw * scale),
        h: Math.round(rh * scale),
        scale,
        rw: Math.round(rw),
        rh: Math.round(rh),
      })
    }
    // The DEVICE-INDEPENDENT canonical logical width for an aspect — long side 1280,
    // short side LOGICAL_SHORT. Constant on every device/context (no clientWidth
    // input), so a Magnify game lays out at the SAME world on a phone and a desktop;
    // the on-screen box just scales it. frameStyle puts this on the iframe ELEMENT's
    // CSS width, which is the only lever that controls inner layout on mobile. (`_key`
    // kept for call-site compatibility; no per-key lock needed now that it's constant.)
    const refWidth = (_key: string, ar: number) =>
      Math.min(ar >= 1 ? Math.round(LOGICAL_SHORT * ar) : LOGICAL_SHORT, MAX_LOGICAL_W)
    // Letterbox a NON-responsive game (logical grw×grh) inside a cabinet at `cabAR`:
    // the cabinet is the declared shape; the game is centered + scaled to fit inside
    // it (never cropped). iw/ih = the game's on-screen size; the gap to w/h shows the
    // cabinet's dark bars. When the cabinet matches the game's aspect there's no gap.
    const letterbox = (grw: number, grh: number) => {
      const cab = fitBox(availW, maxH, cabAR)
      const s = Math.min(cab.w / grw, cab.h / grh, upCap)
      setBox({
        w: Math.round(cab.w),
        h: Math.round(cab.h),
        iw: Math.round(grw * s),
        ih: Math.round(grh * s),
        scale: s,
        rw: grw,
        rh: grh,
      })
    }

    // Expand FOV: in fullscreen / a new tab, FILL the window at its real size so the
    // game reveals MORE of its world (cozy / sandbox). URL games are always expand;
    // hosted games opt in via fov_mode, and only responsive (fluid) games can actually
    // reveal more (a fixed canvas has no extra world; a page would just reflow). IN-PAGE
    // always stays world-locked below, so normal play and leaderboards remain fair.
    if (expanded && gameFov(game) === 'expand' && (passthrough || regime === 'fluid')) {
      setBox(null)
      return
    }
    // Passthrough (raw / URL) IN-PAGE. URL games are cross-origin — we can't reach in, so give
    // them a cabAR box the iframe FILLS natively (scale 0). RAW CODE games render like a fluid
    // game: at the canonical logical width for the cabinet aspect, transform-scaled to fit. That
    // LARGE canonical width is the only thing a mobile browser honours as the nested iframe's
    // inner layout viewport — a small native width is ignored (the game lays out at the device
    // width and shows a zoomed slice). So this makes a raw game reflow to the frame AND scale-to-
    // fit on mobile (no clipped intro), exactly like desktop. CAVEAT: transform-scaling can break
    // a game built around a `position:fixed` root on iOS (its internal coords resolve against the
    // scaled visual viewport) — that's a GAME-SOURCE issue for the creator to fix; the framing
    // win (adapt + no clip) is universal and worth keeping.
    if (passthrough) {
      if (isUrl) {
        const { w, h } = fitBox(availW, maxH, cabAR)
        setBox({ w: Math.round(w), h: Math.round(h), scale: 0, rw: 0, rh: 0 })
      } else {
        const rw = refWidth('raw', cabAR)
        scaledTo(cabAR, rw, rw / cabAR)
      }
      return
    }

    // Custom: the creator's exact logical size IS the render size.
    if (sizeMode === 'custom') {
      const rw = Math.max(1, Math.round(game.frame_w ?? 1280))
      const ar = clampAspect(rw / Math.max(1, game.frame_h ?? 720))
      scaledTo(ar, rw, rw / ar)
      return
    }
    // Forced preset shape: render at the capped in-page logical size for its AR.
    if (sizeMode !== 'auto_fit') {
      const ar = PLAYER_SIZE_AR[sizeMode]
      const rw = refWidth('p:' + sizeMode, ar)
      scaledTo(ar, rw, rw / ar)
      return
    }

    // Still detecting → the real frame sits at 16:9 (a landscape container) while
    // the hidden portrait probe measures alongside it. Never the stored size.
    if (regime == null) {
      setBox(null)
      return
    }

    // Fluid (responsive): FILLS whatever cabinet it's given. Lock the logical size to
    // the (capped) in-page frame at the cabinet aspect, then scale to fit — so
    // fullscreen only magnifies, never reveals more of the world.
    if (regime === 'fluid') {
      const rw = refWidth('f', cabAR)
      scaledTo(cabAR, rw, rw / cabAR)
      return
    }

    if (regime === 'dom') {
      if (contentH == null) {
        setBox(null)
        return
      }
      // Page games render at the DEVICE-INDEPENDENT canonical width (same lever as
      // fluid): the iframe element is MAX_LOGICAL_W wide on EVERY device, so the page
      // reflows to the SAME desktop layout on a phone as on a monitor, then scales to
      // fit. This is what stops a page game collapsing into a narrow "custom" tower on
      // mobile — it frames to the same widescreen-ish shape it has on desktop. (Before,
      // rw tracked the live container width, which is ~375 on a phone → tall reflow.)
      // The height comes from the canonical-width content measurement, seeded from the
      // 1280-wide landscape probe (see finishDecide) so it never measures narrow first.
      // Lock the height once the layout has settled so zoom/resize only SCALE the frame.
      const cache = refLockRef.current
      if (ready && !cache.get('dom-h') && contentH > 1) cache.set('dom-h', contentH)
      const rw = MAX_LOGICAL_W
      const rh = cache.get('dom-h') || contentH
      // Non-natural cabinet → letterbox the whole page inside it (centered, bars).
      if (!isAutoShape) {
        letterbox(rw, rh)
        return
      }
      // Natural cabinet (the default): scale the whole page to fit the box, everything
      // visible, no bars. BUT if fitting the HEIGHT would shrink the on-screen WIDTH
      // below a usable minimum — a tall page collapsing into a sliver — fill the width
      // instead and let the page scroll vertically (web-native). Desktop pages scale
      // well above MIN_PAGE_W, so their framing is untouched; only the sliver flips.
      const fitAll = Math.min(availW / rw, maxH / rh, upCap)
      const fit = rw * fitAll < MIN_PAGE_W ? Math.min(availW / rw, upCap) : fitAll
      setBox({ w: Math.round(rw * fit), h: Math.round(rh * fit), scale: fit, rw, rh })
      return
    }

    // Fixed: an intrinsic-size canvas. Letterbox it inside the cabinet — a natural
    // cabinet fills with no bars; any other declared shape centers it with bars.
    if (!nat) {
      setBox(null)
      return
    }
    letterbox(nat.w, nat.h)
  }, [nat, contentH, regime, cabAR, isAutoShape, sizeMode, expanded, ready, passthrough, fitContainer, game.fov_mode, game.frame_w, game.frame_h])

  useLayoutEffect(() => {
    recompute()
  }, [recompute])

  // Workspace mode: re-fit when the CONTAINER resizes (the window may not) — e.g. Studio
  // collapsing its console or chat panel changes the panel box without a window resize.
  useEffect(() => {
    if (!fitContainer || expanded) return
    const el = availRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => recompute())
    ro.observe(el)
    return () => ro.disconnect()
  }, [fitContainer, expanded, recompute])
  useEffect(() => {
    let lastW = window.innerWidth
    // Mobile browsers fire 'resize' when the URL bar hides/shows on SCROLL — that
    // changes innerHEIGHT only, which would resize a height-constrained (portrait)
    // in-page frame mid-scroll (landscape is width-constrained, so it stays put —
    // that's why only portrait drifts). Ignore height-only resizes for the in-page
    // player so the frame is rock-solid while scrolling; the expanded/theater view
    // still tracks both (it fills the window and never page-scrolls).
    const onResize = () => {
      if (!expanded && window.innerWidth === lastW) return
      lastW = window.innerWidth
      recompute()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', recompute)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', recompute)
    }
  }, [recompute, expanded])
  // Report what auto-detection found (independent of any creator override), so
  // the draft "Display" control can show "detected: X".
  useEffect(() => {
    // Linked games are cross-origin Expand: they fill whatever box we hand them, so
    // they can present ANY orientation. Report multi-orient with a widescreen default
    // so the Display control offers the orientation chips (no detection runs for them).
    // URL games (cross-origin) can't be detected, and a raw game with no shape-sniff never
    // detects → report 'linked' immediately so the Display control still appears.
    if (isUrl || (rawCode && !detectShape)) {
      onDetectRef.current?.('Widescreen', detectedAR, 'linked')
      return
    }
    // Still detecting (cabinet, or an editor raw-sniff): hold, but a sniffed raw game keeps
    // showing the Display control with a provisional 'linked' until its regime settles.
    if (regime == null) {
      if (rawCode) onDetectRef.current?.('Widescreen', detectedAR, 'linked')
      return
    }
    let label: string
    if (regime === 'fluid') label = defaultPortrait ? 'Portrait' : 'Widescreen'
    else if (regime === 'dom') label = 'Page layout'
    else if (nat) {
      const ar = nat.w / nat.h
      label = ar >= 1.15 ? 'Widescreen' : ar <= 0.87 ? 'Portrait' : 'Square-ish'
    } else label = 'Fixed shape'
    // V2: a non-rigid fixed/page game is RESHAPEABLE now (it gets the toggle), so report
    // 'responsive' — only a high-confidence RIGID game is truly 'fixed' (one shape). This
    // is what stops chat-siege/stream-siege-class games reading "Fixed size" in the editor.
    const gameType: GameType =
      regime === 'fluid' || (FRAMING_V2 && verdict !== null && !verdict.rigid) ? 'responsive' : 'fixed'
    // The TRUE natural shape (dims + aspect). For a RAW game the internal `detectedAR` is forced
    // to portrait/landscape (the passthrough branch can't see the real shape), so derive the
    // genuine aspect from the settled regime — a fixed canvas's intrinsic size, a page's content
    // height at the canonical width, or a fluid game's orientation default. The editor reports
    // THIS to label "Auto · Best fit" correctly AND to bake a concrete shape (a square/page game
    // needs frame_w/frame_h, since the public player can only read portrait/landscape from 'auto').
    let naturalW: number
    let naturalH: number
    let naturalAR: number
    if (regime === 'fixed' && nat) {
      naturalW = nat.w
      naturalH = nat.h
      naturalAR = nat.w / nat.h
    } else if (regime === 'dom' && contentH && contentH > 0) {
      naturalW = MAX_LOGICAL_W
      naturalH = contentH
      naturalAR = MAX_LOGICAL_W / contentH
    } else {
      // fluid (or an unmeasured fixed/dom fallback): the canonical landscape/portrait shape.
      naturalW = defaultPortrait ? LOGICAL_SHORT : MAX_LOGICAL_W
      naturalH = defaultPortrait ? MAX_LOGICAL_W : LOGICAL_SHORT
      naturalAR = detectedAR
    }
    onDetectRef.current?.(label, naturalAR, gameType, {
      regime,
      naturalW,
      naturalH,
      fillsContainer: regime === 'fixed' ? fillsContainerRef.current : true,
    })
  }, [isUrl, rawCode, detectShape, regime, defaultPortrait, nat, contentH, detectedAR, verdict])

  // Once the real play frame is up and settled, tell it to lock its layout
  // viewport — only the real frame (never the detection probes), so a
  // device-width responsive game can't be reshaped by browser zoom.
  useEffect(() => {
    if (lockViewSentRef.current || !isCode || !ready || regime == null || !worldLock) return
    const win = realFrameRef.current?.contentWindow
    if (win) {
      win.postMessage({ __gameslop_lockview: 1 }, '*')
      lockViewSentRef.current = true
    }
  }, [isCode, ready, regime, worldLock])
  useEffect(() => {
    boxRef.current = box
  }, [box])
  // Tell the game what backing-store density to draw at (= native × magnification)
  // and nudge it to redraw. PRIMARY (zoom) path: CSS `zoom` already raised the
  // iframe's REAL devicePixelRatio by box.scale, so the multiplier is 1 and this
  // just triggers the redraw. FALLBACK (transform) path: the browser did NOT raise
  // dpr, so the shim multiplies by box.scale. Either way the game ends up reading
  // native × box.scale and draws a full-density buffer. Re-sent whenever box.scale
  // changes (entering fullscreen, page-zoom while there, orientation) so the canvas
  // re-reads dpr. innerWidth is never touched. (Shim lives in src/lib/sandbox.ts.)
  const dprKeyRef = useRef('')
  useEffect(() => {
    if (!isCode || !ready || !box || !worldLock) return
    const win = realFrameRef.current?.contentWindow
    if (!win) return
    // On the transform path, tell the game its dpr = native × box.scale = the actual
    // DISPLAY density (device px per canonical CSS px). This mirrors the zoom path,
    // where CSS `zoom` already raises the real dpr to ≈native × box.scale. Critically
    // it must apply when box.scale < 1 too (the in-page / phone case): otherwise the
    // game reads the raw native dpr (≈3 on a phone), and any game that couples its
    // ZOOM to devicePixelRatio (e.g. Carz: scale = …×dpr) over-magnifies on mobile —
    // differently per orientation. With this, dpr-coupled rendering is consistent
    // across devices AND orientations. (The buffer also ends up matching the real
    // device pixels, so sharpness is unchanged.)
    const mul = !(zoomSafe && ZOOM_SUPPORTED && !coarsePointer) ? Math.min(8, box.scale) : 1
    const key = mul.toFixed(3) + ':' + box.scale.toFixed(3)
    if (key === dprKeyRef.current) return
    dprKeyRef.current = key
    win.postMessage({ __gameslop_dpr: mul }, '*')
  }, [isCode, ready, zoomSafe, box, worldLock])
  useEffect(() => {
    const onFs = () => setIsFs(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])
  // Universal, game-blind zoom lock WHILE FULLSCREEN: block the browser-zoom
  // gestures (ctrl/⌘ + wheel/pinch, and the +/-/0 keys) at the page level too, so
  // fullscreen stays fixed for every game regardless of how it's built. In-page
  // zoom is intentionally left alone. (Keyboard zoom is best-effort — some
  // browsers handle ⌘/ctrl +/- below the page and won't honour preventDefault.)
  useEffect(() => {
    if (!expanded || allowPinch) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault()
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '_', '0'].includes(e.key)) e.preventDefault()
    }
    // Safari / macOS + iOS trackpad pinch fires gesture* events (NOT ctrl+wheel),
    // so the wheel block above misses it. The in-iframe block (src/lib/sandbox.ts)
    // already cancels these over the GAME surface — which is why a WIDESCREEN game
    // (fills the screen, no bars) stays locked. But a pillar/letter-boxed game
    // (e.g. a portrait game on a widescreen monitor) leaves bare ".play-stage"
    // bars that are PARENT-page surface, only covered by this page-level block.
    // Without gesture handling here, pinch-zoom over those bars escaped — the
    // "zoom works after toggling to portrait" bug. Mirror the in-iframe block.
    const onGesture = (e: Event) => e.preventDefault()
    document.addEventListener('wheel', onWheel, { passive: false, capture: true })
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('gesturestart', onGesture, { passive: false, capture: true })
    document.addEventListener('gesturechange', onGesture, { passive: false, capture: true })
    document.addEventListener('gestureend', onGesture, { passive: false, capture: true })
    return () => {
      document.removeEventListener('wheel', onWheel, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('gesturestart', onGesture, true)
      document.removeEventListener('gesturechange', onGesture, true)
      document.removeEventListener('gestureend', onGesture, true)
    }
  }, [expanded, allowPinch])
  useEffect(() => {
    if (!pseudoFs) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPseudoFs(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [pseudoFs])
  // Big-screen modes (true fullscreen, the iOS pseudo-fs overlay, and the /play theater)
  // must use the WHOLE viewport. `html { scrollbar-gutter: stable }` (index.css) otherwise
  // keeps a ~15px scrollbar gutter reserved on the RIGHT even with no scrollbar — the game
  // (sized from 100vw / window.innerWidth, which include that column) can't cover it, so the
  // dark page bg shows as a thin sliver on the right of every game. Drop the gutter and lock
  // scroll while expanded (the page behind is hidden anyway); restore on exit. Now 100vw /
  // innerWidth / inset:0 all equal the real painted width, so the box fills edge-to-edge.
  useEffect(() => {
    if (!expanded) return
    const html = document.documentElement
    const body = document.body
    const prevGutter = html.style.scrollbarGutter
    const prevHtmlOverflow = html.style.overflow
    const prevBodyOverflow = body.style.overflow
    html.style.scrollbarGutter = 'auto'
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    return () => {
      html.style.scrollbarGutter = prevGutter
      html.style.overflow = prevHtmlOverflow
      body.style.overflow = prevBodyOverflow
    }
  }, [expanded])

  const toggleFs = () => {
    const el = stageRef.current
    if (!el) return
    if (isFs) {
      void document.exitFullscreen()
      return
    }
    if (pseudoFs) {
      setPseudoFs(false)
      return
    }
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => setPseudoFs(true))
    } else {
      setPseudoFs(true)
    }
  }

  // Advance to the next stop in the resolved cabinet cycle (wraps at the end).
  const cycleNext = (): CabinetStop => {
    if (cycle.length < 2) return effectiveStop
    const i = cycle.findIndex((s) => s.key === effectiveStop.key)
    return cycle[(i + 1) % cycle.length] ?? effectiveStop
  }
  const toggleOrient = () => {
    const next = cycleNext()
    setShapeKey(next.key)
    onToggleOrient?.(next.key)
  }

  // Every regime now renders at a fixed logical size and CSS-scales to fit (so
  // the container only magnifies). Forced/custom shapes scale too, not just
  // auto_fit — hence no sizeMode guard here.
  const scaled = !!box && box.scale > 0 && box.rw > 0
  // NB: no width/height CSS transition. Transitioning the width of a box that
  // contains an <iframe> can wedge the layout (the box gets stuck at its old
  // width on an orientation toggle). Snapping is correct; the animation isn't
  // worth the bug.
  // No computed box: a URL game while EXPANDED (theater/fullscreen), or a code game
  // mid-detection. Expanded → FILL the window (this is the URL game's "unframed,
  // FOV-resizes with the window" Expand behaviour, and fullscreen for any game);
  // in-page keep the 16:9 placeholder so the layout doesn't jump while detecting.
  const boxStyle: CSSProperties = box
    ? { width: box.w, height: box.h }
    : expanded
      ? { width: '100%', height: '100%' }
      : { width: '100%', aspectRatio: '16 / 9' }
  const stageStyle: CSSProperties = expanded || !box ? {} : { width: box.w }
  // The inner "screen": the game's on-screen rect, centered in the cabinet (box) by
  // the box's flexbox. Equals the cabinet when the game fills it (responsive, or a
  // natural-shape cabinet); smaller — leaving dark cabinet bars — when a fixed/page
  // game is letterboxed in a non-matching cabinet. No box yet → fill (placeholder).
  const screenStyle: CSSProperties = box
    ? { width: box.iw ?? box.w, height: box.ih ?? box.h }
    : { width: '100%', height: '100%' }
  // Use CSS zoom only when the engine supports it AND it hasn't proven unfair on
  // this engine (innerWidth drift). Otherwise fall back to transform + the dpr-shim.
  // NEVER use `zoom` on a touch device: its propagation into a nested iframe is
  // unspecified and WebKit (iOS) changes the framed doc's innerWidth under it —
  // which would defeat the fixed-canonical-width lever and put the game back tiny in
  // the corner. `transform: scale` never reflows the inner doc, so it's the reliable
  // magnifier on mobile (a small softness on heavy downscale is the accepted cost).
  // `coarsePointer` is computed once up top (shared with the dpr-shim multiplier).
  const useZoom = zoomSafe && ZOOM_SUPPORTED && !coarsePointer
  const frameStyle: CSSProperties =
    scaled && box
      ? useZoom
        ? {
            position: 'absolute',
            top: 0,
            left: 0,
            width: box.rw,
            height: box.rh,
            // CSS `zoom` magnifies AND re-rasterizes at the higher density, so the
            // whole game — canvas AND its HTML/text overlays (e.g. an intro screen)
            // — stays sharp in fullscreen, while innerWidth stays box.rw (fairness).
            // The dpr-shim multiplier is 1 here (zoom already raised the real dpr).
            zoom: box.scale,
          }
        : {
            // Fallback (engine without `zoom`, or one where zoom changes innerWidth
            // — caught by the fairness guard): transform-scale + the dpr-shim. Canvas
            // stays sharp (the shim boosts its buffer); HTML/text overlays read soft
            // under heavy zoom-out — the documented limit on that engine.
            position: 'absolute',
            top: 0,
            left: 0,
            width: box.rw,
            height: box.rh,
            transform: `scale(${box.scale})`,
            transformOrigin: 'top left',
          }
      : { position: 'absolute', inset: 0, width: '100%', height: '100%' }

  // ANY game can now cycle shapes (the cabinet reshapes around it), so the toggle
  // shows whenever there are genuinely 2+ DISTINCT cabinet stops (a single shape, or
  // Auto+Widescreen that dedups to one, shows nothing — same calm as before). Hidden
  // when the creator forced a legacy shape (sizeMode ≠ auto_fit). Hosted games hide it
  // in fullscreen (the cabinet is locked there); URL games hide it once EXPANDED (they
  // fill the window in theater/fullscreen, so a shape toggle is meaningless there).
  const showOrient =
    sizeMode === 'auto_fit' &&
    cycle.length > 1 &&
    (passthrough ? !expanded : !fsActive)
  const detecting = isCode && regime === null && canPlay

  // Pop-out target: an explicit `popoutHref` (e.g. Studio's `/play-studio` scratch theater)
  // wins; otherwise the served game's `/play/<slug>`. Explicit `null` (a synthetic game with
  // no slug) hides the button. The live shape rides along so the pop-out inherits it.
  const popoutBase = popoutHref !== undefined ? popoutHref : game.slug ? `/play/${game.slug}` : null
  const popoutTarget = popoutBase
    ? `${popoutBase}${popoutBase.includes('?') ? '&' : '?'}shape=${effectiveStop.key}`
    : null

  return (
    <div className="play-area" ref={availRef}>
      <div
        className={`play-stage${pseudoFs ? ' play-stage--pseudo-fs' : ''}`}
        ref={stageRef}
        style={stageStyle}
      >
        <div className="play-stage__box" style={boxStyle}>
          {canPlay ? (
            <>
              {detecting && (
                // Two hidden, fixed-size probes settle the regime, then unmount. For a
                // CABINET game they're shown INSTEAD of the real frame (still detecting); for
                // a RAW shape-sniff they run ALONGSIDE the already-visible raw frame (below).
                // Off-screen-clipped but laid out at their probe sizes so each game reports
                // the canvas it picks for that orientation.
                <>
                  <GameFrame
                    game={game}
                    title={`${game.title} (landscape probe)`}
                    eager
                    frameRef={(el) => {
                      landProbeRef.current = el
                    }}
                    /* FIXED desktop width (not the live container) → the game lays
                       out at its desktop width on EVERY device (the iframe element's
                       CSS width is the layout lever), so the regime verdict is the
                       same on phone and desktop. A container-filled probe is only
                       ~343px on a phone, which makes fluid games misread as fixed.
                       Off-screen-clipped by .play-stage__box (overflow:hidden). */
                    style={{ ...PROBE_STYLE, width: PROBE_LAND_W, height: PROBE_LAND_H }}
                  />
                  <GameFrame
                    game={game}
                    title={`${game.title} (portrait probe)`}
                    eager
                    frameRef={(el) => {
                      portProbeRef.current = el
                    }}
                    style={{ ...PROBE_STYLE, width: PROBE_PORT_W, height: PROBE_PORT_H }}
                  />
                </>
              )}
              {/* A raw game renders immediately even while its shape-sniff probes run (rawCode
                  is ready from the start); a cabinet game only after detection settles. */}
              {(!detecting || rawCode) && (
                <div className="play-stage__screen" style={screenStyle}>
                  <GameFrame
                    game={game}
                    title={game.title}
                    eager
                    persist
                    errorBeacon={errorBeacon}
                    frameRef={(el) => {
                      realFrameRef.current = el
                    }}
                    style={{ ...frameStyle, opacity: ready ? 1 : 0, transition: 'opacity 200ms ease' }}
                  />
                </div>
              )}
              {!ready && (
                <div className="play-stage__loading" aria-label="Loading game" role="img">
                  <Slopling pose="loading" size={64} />
                </div>
              )}
            </>
          ) : (
            <div className="game-frame game-frame--broken" style={frameStyle}>
              <p>This game is unavailable.</p>
            </div>
          )}
        </div>

        {debug && (
          <div
            style={{
              position: 'absolute',
              top: 4,
              left: 4,
              zIndex: 10,
              background: 'rgba(0,0,0,0.82)',
              color: '#9bff9b',
              font: '11px/1.35 ui-monospace, monospace',
              padding: '6px 8px',
              borderRadius: 6,
              pointerEvents: 'none',
              maxWidth: '92%',
              whiteSpace: 'nowrap',
            }}
          >
            <div>regime {String(regime)} · shape {effectiveStop.key} · cab {cabAR.toFixed(2)}{box && ((box.iw ?? box.w) < box.w - 1 || (box.ih ?? box.h) < box.h - 1) ? ' LETTERBOX' : ' fill'}</div>
            <div>path {useZoom ? 'ZOOM' : 'TRANSFORM'} · coarse {String(coarsePointer)}</div>
            <div>iframe(rw×rh) {box ? `${box.rw}×${box.rh}` : '—'}</div>
            <div>cabinet {box ? `${box.w}×${box.h}` : '—'} · screen {box ? `${box.iw ?? box.w}×${box.ih ?? box.h}` : '—'} · scale {box ? box.scale.toFixed(3) : '—'}</div>
            <div>game innerW×H {dbgGame ? `${dbgGame.vw}×${dbgGame.vh}` : '—'}</div>
            <div>game canvas {dbgGame ? `${dbgGame.cbw}×${dbgGame.cbh}` : '—'}</div>
            <div>game dpr {dbgGame ? dbgGame.dpr.toFixed(2) : '—'}</div>
            {dbgV2 && (
              <div style={{ color: (regime === 'fluid') !== (dbgV2.offer === 'two') ? '#ffd34d' : '#9bff9b' }}>
                V2 {dbgV2.offer === 'two' ? 'OFFER 2' : 'LOCK 1'} · rigid {String(dbgV2.rigid)} · distort{' '}
                {String(dbgV2.distorting)} · natAR {dbgV2.naturalAR.toFixed(2)}
                {(regime === 'fluid') !== (dbgV2.offer === 'two') ? ' ⚠DIVERGES' : ''}
              </div>
            )}
            {dbgV2 && <div>v2: {dbgV2.note}</div>}
            <div style={{ color: coarsePointer ? '#9bff9b' : '#888' }}>
              flip coarse {String(coarsePointer)} · devP {String(deviceP)} · exp {String(expanded)} ·
              cyc {cycle.length} · stop {effectiveStop.key}
            </div>
          </div>
        )}

        {rotateHint && (
          <div
            role="status"
            style={{
              position: 'absolute',
              bottom: 16,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 12,
              background: 'rgba(0,0,0,0.72)',
              color: '#fff',
              font: '600 13px/1 Inter, system-ui, sans-serif',
              padding: '8px 14px',
              borderRadius: 999,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            ↻ Rotate your device
          </div>
        )}

        <div className="play-stage__controls">
          {showOrient && (
            <button
              type="button"
              className="play-stage__ctl play-stage__orient"
              onClick={toggleOrient}
              title={`Switch to ${stopLabel(cycleNext())}`}
              aria-label={`Switch to ${stopLabel(cycleNext())}`}
            >
              {effectiveStop.ar < 1 ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="6" y="3" width="12" height="18" rx="2" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="6" width="18" height="12" rx="2" />
                </svg>
              )}
            </button>
          )}
          <button
            type="button"
            className="play-stage__ctl"
            onClick={toggleFs}
            title={fsActive ? 'Exit fullscreen' : 'Fullscreen'}
            aria-label={fsActive ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {fsActive ? (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
            )}
          </button>
          {/* Pop out into the full-window /play theater in a new tab. The
              arrow-LEAVING-a-box glyph (not the fullscreen expand-arrows) says
              "this leaves the page", so it reads distinctly from Fullscreen
              sitting beside it. Hidden once we're already maximized (fullscreen
              or theater) — popping out of the thing you're in is meaningless. */}
          {!expanded && popoutTarget && (
            <a
              className="play-stage__ctl"
              href={popoutTarget}
              target="_blank"
              rel="noopener noreferrer"
              title="Pop out to a resizable window"
              aria-label="Pop out to a resizable window"
              onClick={(e) => {
                // Plain click → a resizable popup WINDOW (best for seeing how a game adapts
                // to resizing). Ctrl/⌘/middle/shift-click fall through to the href = a tab.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                e.preventDefault()
                window.open(popoutTarget, '_blank', 'popup,width=960,height=620')
              }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h6v6" />
                <path d="M20 4l-8 8" />
                <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
              </svg>
            </a>
          )}
        </div>
      </div>
    </div>
  )
})

import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { GamePlayer, type GamePlayerHandle } from '../components/GamePlayer'
import { CropModal } from '../components/CropModal'
import { GenrePicker } from '../components/GenrePicker'
import {
  clearCover,
  deleteGame,
  getOrCreateRevision,
  publishGame,
  publishRevision,
  saveCover,
  saveNaturalSize,
  updateGame,
} from '../lib/games'
import { captureGameCover } from '../lib/capture'
import { inlineZip } from '../lib/inlineZip'
import { detectSource } from '../lib/source'
import {
  ORIENT_PRIORITY,
  bakeOrientation,
  defaultFov,
  deviceFromMobileFriendly,
  isMobileFriendly,
  isPortraitAR,
  isWideAR,
  parseOrientations,
  serializeOrientations,
  shapeWord,
  type DetectRegime,
  type FovMode,
  type GameType,
  type InterventionLevel,
  type OrientChoice,
  type Orientation,
  type PlayerSize,
} from '../lib/player'
import { gameUrl } from '../lib/origin'
import type { Game, GameWithCreator } from '../lib/types'
import { NotFound } from './NotFound'

// The creator picks which orientations the game can be played in: Auto (the
// detected shape) plus optionally Widescreen / Portrait. Stored as the
// `orientations` set; the player cycles through them. Only fluid games can hold
// more than one — fixed/page games are always a single shape.
const ORIENT_CHIPS: { key: OrientChoice; label: string; icon: ReactNode }[] = [
  {
    key: 'auto',
    label: 'Auto',
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l2.2 6.3L21 11.5l-6.8 2.2L12 21l-2.2-7.3L3 11.5l6.8-2.2z" />
      </svg>
    ),
  },
  {
    key: 'widescreen',
    label: 'Widescreen',
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="6" width="18" height="12" rx="2" />
      </svg>
    ),
  },
  {
    key: 'portrait',
    label: 'Portrait',
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="6" y="3" width="12" height="18" rx="2" />
      </svg>
    ),
  },
]

// Custom lives behind an "advanced" reveal — kept out of the main rail so players
// never face a 5+ way toggle. Its own icon for that section.
const CUSTOM_ICON = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 2v14a2 2 0 0 0 2 2h14" />
    <path d="M2 6h14a2 2 0 0 1 2 2v14" />
  </svg>
)

// Show the real paste shortcut for the platform, so the paste path is discoverable
// (the page-level paste listener catches it anywhere — the hint just names the key).
const PASTE_KEY =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? '⌘V'
    : 'Ctrl+V'


// In-page framing is ALWAYS Raw now (Plank A — GameSlop never reframes a game on the page;
// see docs/framing-decouple-plan.md). The only display lever for a hosted code game is the
// fullscreen-only "Fill the screen" toggle (fov_mode 'magnify' = on), which magnifies on
// fullscreen/pop-out without touching the in-page render. URL games show a read-only note.

/**
 * The owner's game workspace, for two kinds of private draft:
 *  - A real DRAFT (revises = null): a never-served game. Primary action =
 *    "Serve Slop".
 *  - A working-copy REVISION (revises = parent id): private edits to a LIVE
 *    game. The original stays served and in the feeds the whole time; primary
 *    action = "Serve changes", which promotes this copy onto it.
 * Both auto-save (they're private) and are phone-testable by their own slug.
 * Opening a live game here directly just bounces into its working copy.
 */
export function PreviewPage({
  slug,
  onNeedLogin,
}: {
  slug: string
  onNeedLogin: () => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()

  const [game, setGame] = useState<GameWithCreator | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'notfound'>('loading')
  const [parentSlug, setParentSlug] = useState<string | null>(null)

  // editable fields
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [genres, setGenres] = useState<string[]>([])
  // ONE box now — code OR a URL, auto-detected, with drop / browse / paste (parity
  // with the Serve-slop box). The old "Paste code / Paste a URL" toggle is gone.
  // sourceType / code / url are DERIVED from this below, so all the framing, save,
  // and serve logic downstream is untouched.
  const [source, setSource] = useState('')
  const [sourceFile, setSourceFile] = useState<string | null>(null)
  const [sourceBundleNote, setSourceBundleNote] = useState<string | null>(null)
  const [sourceDrag, setSourceDrag] = useState(false)
  const [sourceNotice, setSourceNotice] = useState<string | null>(null)
  const sourceFileRef = useRef<HTMLInputElement>(null)

  const kind = detectSource(source)
  const sourceType: 'code' | 'url' = kind === 'url' ? 'url' : 'code'
  const code = kind === 'url' ? '' : source
  const url = kind === 'url' ? source.trim() : ''
  // Off by default — "Mobile friendly" is opt-in after the creator tests on a
  // phone. (When editing, the load effect syncs this to the game's saved value.)
  const [mobileFriendly, setMobileFriendly] = useState(false)

  // what the player actually renders (only changes on "Update preview")
  const [previewGame, setPreviewGame] = useState<Game | null>(null)

  // Thumbnail (cover image): the static image shown on cards. Set from a captured
  // gameplay frame, an uploaded+cropped image, or an auto snapshot at serve time.
  const playerRef = useRef<GamePlayerHandle>(null)
  const [coverUrl, setCoverUrl] = useState<string | null>(null)
  // Provenance of the current cover: true = an auto frame grabbed at serve, false =
  // the creator's own upload, null = none / a legacy pre-flag row. Drives whether the
  // card nudges "replace this auto frame" or leaves a deliberate upload alone.
  const [coverIsAuto, setCoverIsAuto] = useState<boolean | null>(null)
  const [coverBusy, setCoverBusy] = useState(false)
  const [coverMsg, setCoverMsg] = useState<string | null>(null)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  // The cover box doubles as a drop / browse / paste target (like the Serve-slop box).
  const [coverDrag, setCoverDrag] = useState(false)
  const coverInputRef = useRef<HTMLInputElement>(null)

  const [busy, setBusy] = useState<'serve' | 'publish' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')

  // "Display" — the SHAPE set the player cycles through (the cabinet cycle).
  const [orientSet, setOrientSet] = useState<OrientChoice[]>(['auto'])
  const [detected, setDetected] = useState<string | null>(null)
  // The game's true natural aspect (w/h), reported by the player. Drives the Auto
  // shape word and which built-in chips are worth offering.
  const [detectedAR, setDetectedAR] = useState(16 / 9)
  // The detected game TYPE (responsive / fixed / linked) — a read-only caption.
  const [gameType, setGameType] = useState<GameType | null>(null)
  // The detection REGIME (fluid / fixed / dom) — now only tweaks the Keep-shape hint wording and
  // feeds the type-correct fov DEFAULT baked at Serve (defaultFov). The Fill/Keep options
  // themselves mean the same fixed thing on every game. Null until detection settles.
  const [regime, setRegime] = useState<DetectRegime | null>(null)
  // (Shape chips are always shown now — no collapse/expand picker.)
  // Fullscreen behavior (fullscreen / new tab), stored in fov_mode: 'expand' = "Fill" (the game
  // fills the whole window) or 'magnify' = "Keep shape" (locked proportions, scaled as one piece).
  // Shown for EVERY code game; linked (URL) games can't be locked, so they get a read-only note.
  // Starts at Fill — the common case — then detection swaps to the type-correct default if untouched.
  const [fovMode, setFovMode] = useState<FovMode>('expand')
  // Framing mode: 'cabinet' (default — GameSlop frames it) or 'raw' (passthrough —
  // the game frames itself; no scale / letterbox / world-lock). Code games only; URL
  // games are inherently raw. Stored in intervention_level.
  const [interventionLevel, setInterventionLevel] = useState<InterventionLevel>('cabinet')
  // Custom shape sits behind a "Custom size" reveal (opened automatically when a
  // game already declares a custom shape, so editing it shows the box).
  const [showCustom, setShowCustom] = useState(false)
  // Custom-shape aspect (only meaningful when the 'custom' chip is on). Stored in the
  // existing frame_w/frame_h columns as a W:H ratio; defaults to 16:9. The cabinet
  // scales to fit, so it's a SHAPE, not a pixel size.
  const [customW, setCustomW] = useState(16)
  const [customH, setCustomH] = useState(9)

  // Keep the editor's controls from jumping when the creator toggles orientation: the
  // player reserves the height of its TALLEST selected shape and bottom-anchors (CSS),
  // so a taller toggle grows the frame UPWARD into reserved space instead of pushing
  // everything below it down. Mirrors GamePlayer's box height = min(w/aspect, 0.8*vh).
  // Keep the creator's click point from jumping when they toggle orientation. The
  // player frame changes HEIGHT (widescreen ⇄ portrait), which reflows everything below
  // it. Rather than reserving space (which left a gap before the frame was actually tall
  // and jumped the other way when it shrank), we absorb the change into the SCROLL
  // position: right after a framing toggle, if the frame's height changes we scroll by
  // the same delta, so the controls below it hold still under the cursor — whether the
  // frame got TALLER or shorter. Gated to a recent toggle so the initial load / shape
  // detection never hijacks the scroll. playerEl is a CALLBACK ref (the player only
  // mounts after the game loads, so a plain [] effect would run too early).
  const lastFramingActionRef = useRef(0)
  const [playerEl, setPlayerEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!playerEl) return
    let prevH = playerEl.getBoundingClientRect().height
    const onResize = () => {
      const h = playerEl.getBoundingClientRect().height
      const delta = h - prevH
      prevH = h
      if (delta !== 0 && Date.now() - lastFramingActionRef.current < 700) {
        window.scrollBy(0, delta)
      }
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(playerEl)
    return () => ro.disconnect()
  }, [playerEl])

  const hydratedRef = useRef(false)
  const savedSnapshotRef = useRef('')
  const redirectedRef = useRef(false)
  // Only persist the framing once the creator actually touches it, so the
  // load-time derivation below doesn't trigger a redundant write.
  const framingTouchedRef = useRef(false)
  // Fires once per load: resolves a raw game's detected shape + fullscreen default into concrete
  // stored columns (so the served game matches the editor, not a widescreen guess). Guards re-fire.
  const orientResolvedRef = useRef(false)
  // The creator deliberately picked a Fill/Keep fullscreen behavior → never override with the
  // type-correct default. (Separate from framingTouchedRef so shape and fullscreen stay independent.)
  const fovTouchedRef = useRef(false)
  // The loaded row already had a concrete fov_mode (a served / previously-baked game) → respect it;
  // only a NULL fov (a fresh draft) gets the detected default baked in on resolve.
  const fovWasStoredRef = useRef(false)
  // The TRUE natural pixel size from detection — baked into frame_w/frame_h for a non-standard
  // (square/4:3/page) "best fit" game so the probe-free public player lands its real aspect.
  const detectedDimsRef = useRef<{ w: number; h: number } | null>(null)

  const load = useCallback(async () => {
    if (!supabase) {
      setStatus('notfound')
      return
    }
    const { data } = await supabase
      .from('games')
      .select('*, creator:profiles!games_creator_id_fkey(username,display_name,avatar_url)')
      .eq('slug', slug)
      .maybeSingle()
    if (!data) {
      setStatus('notfound')
      return
    }
    const g = data as GameWithCreator
    setGame(g)
    setTitle(g.title)
    setDescription(g.description ?? '')
    setGenres(g.genres ?? [])
    setSource(g.source_type === 'url' ? (g.external_url ?? '') : (g.code ?? ''))
    setSourceFile(null)
    setSourceBundleNote(null)
    setSourceNotice(null)
    setMobileFriendly(isMobileFriendly(g.device_optimization))
    setCoverUrl(g.cover_url)
    setCoverIsAuto(g.cover_is_auto ?? null)
    setPreviewGame(g)

    // Derive the orientation set from stored data. Prefer the new column; fall
    // back to a sensible set for legacy rows (retired locked shapes collapse to
    // Auto — the player still renders their stored best_player_size until the
    // creator next touches this control).
    const storedOrients = parseOrientations(g.orientations)
    // A best-fit game stores a lone 'custom' + frame_w/h purely so the probe-free PUBLIC player
    // lands its true (square/4:3/page) aspect. In the editor — which re-detects — show it as
    // Auto · Best fit, NOT a creator custom box; re-detection re-bakes it on serve. We seed the
    // dims so a serve without waiting for re-detection still writes the right aspect.
    const storedCustomAR = g.frame_w && g.frame_h ? g.frame_w / g.frame_h : null
    const autoBakedBestFit =
      storedOrients.length === 1 &&
      storedOrients[0] === 'custom' &&
      storedCustomAR != null &&
      !isWideAR(storedCustomAR) &&
      !isPortraitAR(storedCustomAR)
    detectedDimsRef.current =
      autoBakedBestFit && g.frame_w && g.frame_h ? { w: g.frame_w, h: g.frame_h } : null
    setRegime(null)
    setGameType(null)
    setDetected(null)
    if (autoBakedBestFit) setOrientSet(['auto'])
    else if (storedOrients.length) setOrientSet(storedOrients)
    else if (g.best_player_size === 'wide_16_9') setOrientSet(['widescreen'])
    else if (g.best_player_size === 'mobile_portrait_9_16') setOrientSet(['portrait'])
    // Legacy "flexible · opens in X" stored a directional best_orientation. Map
    // it to that explicit single shape — NOT an 'auto' set, since 'auto' re-runs
    // detection and could flip the creator's chosen orientation.
    else if (g.best_orientation === 'landscape') setOrientSet(['widescreen'])
    else if (g.best_orientation === 'portrait') setOrientSet(['portrait'])
    else setOrientSet(['auto'])
    // Seed the custom box only for a REAL creator-custom shape — never for an auto-baked best-fit
    // (that would leak detected px into the box and open the reveal, breaking the Auto · Best fit
    // read). The creator's own custom size still hydrates normally.
    if (g.frame_w && g.frame_h && !autoBakedBestFit) {
      setCustomW(g.frame_w)
      setCustomH(g.frame_h)
    }
    // In-page is ALWAYS Raw now (Plank A). A legacy 'cabinet'/NULL game is coerced to raw +
    // "Fill the screen" ON (fov magnify) so it keeps its fullscreen magnify; an already-raw
    // game keeps its stored fov; a rare cabinet+expand keeps expand. Editing re-saves it
    // concrete; migration 00034 converts un-edited served games.
    orientResolvedRef.current = false
    fovTouchedRef.current = false
    // A concrete stored fov_mode = a served / previously-baked game → respect it (don't let the
    // detected default override the creator's choice on reload). A NULL fov = a fresh draft → the
    // type-correct default gets baked when detection settles.
    const hadStoredFov = g.fov_mode === 'magnify' || g.fov_mode === 'expand'
    fovWasStoredRef.current = hadStoredFov
    const wasCabinet = g.intervention_level !== 'raw' // 'cabinet' or legacy NULL
    setInterventionLevel('raw')
    setFovMode(
      g.fov_mode === 'magnify'
        ? 'magnify'
        : g.fov_mode === 'expand'
          ? 'expand'
          : wasCabinet
            ? 'magnify'
            : 'expand',
    )
    framingTouchedRef.current = false

    hydratedRef.current = false
    // A working copy needs its parent's public slug to return there.
    if (g.revises) {
      const { data: p } = await supabase
        .from('games')
        .select('slug')
        .eq('id', g.revises)
        .maybeSingle()
      setParentSlug((p as { slug: string } | null)?.slug ?? null)
    } else {
      setParentSlug(null)
    }
    setStatus('ready')
  }, [slug])

  useEffect(() => {
    void load()
  }, [load])

  // Once detection is known, collapse a concrete shape that's REDUNDANT with Auto (same
  // aspect) back into 'auto' — so the Auto chip carries that state and stays highlighted.
  // (We hide the Widescreen/Portrait chip when Auto already resolves to it; without this
  // a game stored as 'widescreen' would have a hidden-but-selected chip = nothing lit.)
  // Not a creator edit, so it doesn't mark the framing touched; it persists on next change.
  useEffect(() => {
    if (gameType == null) return
    setOrientSet((prev) => {
      const collapsed = prev.map((c) =>
        (c === 'widescreen' && isWideAR(detectedAR)) || (c === 'portrait' && isPortraitAR(detectedAR))
          ? 'auto'
          : c,
      )
      const next = ORIENT_PRIORITY.filter((c) => collapsed.includes(c))
      const same = next.length === prev.length && next.every((c, i) => c === prev[i])
      return same ? prev : next
    })
  }, [gameType, detectedAR])

  const isRevision = !!game?.revises

  useEffect(() => {
    document.title = `${isRevision ? 'Editing your game' : 'Your draft'} — GAMESLOP`
    return () => {
      document.title = 'GAMESLOP — fresh slop, served daily'
    }
  }, [isRevision])

  // A live game opened directly here → bounce into its private working copy.
  useEffect(() => {
    if (status !== 'ready' || !game || !user) return
    if (user.id !== game.creator_id) return
    if (
      !game.revises &&
      (game.status === 'published' || game.status === 'unpublished') &&
      !redirectedRef.current
    ) {
      redirectedRef.current = true
      void getOrCreateRevision(game, user.id)
        .then((rev) => navigate(`/preview/${rev.slug}`, { replace: true }))
        .catch(() => {
          redirectedRef.current = false
        })
    }
  }, [status, game, user, navigate])

  // The orientation control → stored fields. Until the creator touches it we
  // preserve whatever is stored (so a content-only edit never clobbers a legacy
  // shape). Once touched, every game frames via auto_fit and the chosen
  // orientation SET drives the player's cycle (forced shapes were retired).
  const displayFields = useCallback((): {
    best_player_size: PlayerSize
    best_orientation: Orientation
    frame_w: number | null
    frame_h: number | null
    orientations?: string | null
    fov_mode?: FovMode | null
    intervention_level?: InterventionLevel | null
  } => {
    if (!framingTouchedRef.current) {
      // Preserve stored framing. Deliberately OMIT `orientations` so a
      // content-only save never writes the column — until the creator actually
      // changes orientations (and the 00028 migration is applied).
      return {
        best_player_size: game?.best_player_size ?? 'auto_fit',
        best_orientation: game?.best_orientation ?? 'any',
        frame_w: game?.frame_w ?? null,
        frame_h: game?.frame_h ?? null,
      }
    }
    // Every game can declare a shape set now (the cabinet reshapes around it). The
    // 'custom' shape stores its exact aspect in frame_w/frame_h; other shapes clear it.
    const cleaned = ORIENT_PRIORITY.filter((c) => orientSet.includes(c))
    const hasCustom = cleaned.includes('custom')
    // "Auto · Best fit" stays a lone 'auto' in the editor, but a NON-standard natural shape
    // (square / 4:3 / page) must serialize to a concrete 'custom' + frame_w/frame_h — the
    // probe-free public player resolves 'auto' only to portrait/landscape, so without this it
    // would frame widescreen-with-bars. bakeOrientation returns 'custom' exactly for those shapes.
    const dims = detectedDimsRef.current
    if (cleaned.length === 1 && cleaned[0] === 'auto' && dims) {
      const baked = bakeOrientation(detectedAR, dims.w, dims.h)
      // 'custom' (square/4:3/page) carries its aspect; 'portrait' resolves to the token. Both are
      // baked so the probe-free public player frames the true shape — a raw game's public 'auto'
      // can only resolve landscape, so a portrait or odd shape left as 'auto' would frame wide.
      if (baked.orient === 'custom') {
        return {
          best_player_size: 'auto_fit',
          best_orientation: 'any',
          frame_w: baked.frame_w ?? null,
          frame_h: baked.frame_h ?? null,
          orientations: serializeOrientations(['custom']),
          fov_mode: fovMode,
          intervention_level: interventionLevel,
        }
      }
      if (baked.orient === 'portrait') {
        return {
          best_player_size: 'auto_fit',
          best_orientation: 'any',
          frame_w: null,
          frame_h: null,
          orientations: serializeOrientations(['portrait']),
          fov_mode: fovMode,
          intervention_level: interventionLevel,
        }
      }
    }
    return {
      best_player_size: 'auto_fit',
      best_orientation: 'any',
      frame_w: hasCustom ? Math.max(1, Math.round(customW)) : null,
      frame_h: hasCustom ? Math.max(1, Math.round(customH)) : null,
      orientations: serializeOrientations(cleaned.length ? cleaned : ['auto']),
      fov_mode: fovMode,
      intervention_level: interventionLevel,
    }
  }, [orientSet, customW, customH, fovMode, interventionLevel, detectedAR, game])

  const buildEdits = useCallback(
    () => ({
      title,
      description,
      genres,
      source_type: sourceType,
      code: sourceType === 'code' ? code : null,
      external_url: sourceType === 'url' ? url : null,
      device_optimization: deviceFromMobileFriendly(mobileFriendly),
      ...displayFields(),
    }),
    [title, description, genres, sourceType, code, url, mobileFriendly, displayFields],
  )

  // Auto-save: drafts AND working copies are private, so every edit can safely
  // persist. (Live games never reach this — they bounce to a working copy.) The
  // first run after load just snapshots the baseline.
  useEffect(() => {
    if (status !== 'ready' || !game || game.status !== 'draft') return
    const snap = JSON.stringify({ title, description, genres, source, mobileFriendly })
    if (!hydratedRef.current) {
      hydratedRef.current = true
      savedSnapshotRef.current = snap
      return
    }
    if (snap === savedSnapshotRef.current) return
    setSaveState('saving')
    const t = setTimeout(async () => {
      try {
        await updateGame(game.id, buildEdits())
        savedSnapshotRef.current = snap
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }, 800)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, game, title, description, genres, source, mobileFriendly])

  // The "Display" framing saves on its own (the content auto-save above doesn't
  // track it) — and only after the creator touches it, so the load-time
  // derivation doesn't write back what's already stored.
  useEffect(() => {
    if (status !== 'ready' || !game || game.status !== 'draft') return
    if (!framingTouchedRef.current) return
    setSaveState('saving')
    const t = setTimeout(async () => {
      try {
        await updateGame(game.id, displayFields())
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }, 500)
    return () => clearTimeout(t)
  }, [status, game, displayFields])

  // Read a dropped/browsed/pasted image file and hand it to the crop tool. Any
  // image type works; non-images are rejected with a hint instead of silently
  // doing nothing.
  const loadCoverFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      setCoverMsg('That needs to be an image — PNG, JPG, GIF, or WebP.')
      return
    }
    setCoverMsg(null)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setCropSrc(reader.result)
    }
    reader.readAsDataURL(file)
  }, [])

  // Paste an image straight onto the page to set the thumbnail (parity with the
  // Serve-slop box). Only consumes the event when the clipboard actually holds an
  // image, so pasting text into the title/description fields is untouched. Idle
  // while a crop is already open or a save is in flight.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (coverBusy || cropSrc) return
      const items = e.clipboardData?.items
      if (!items) return
      for (const it of Array.from(items)) {
        if (it.type.startsWith('image/')) {
          const file = it.getAsFile()
          if (file) {
            e.preventDefault()
            loadCoverFile(file)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [coverBusy, cropSrc, loadCoverFile])

  if (status === 'notfound') return <NotFound />
  if (status === 'loading' || !game || !previewGame) {
    return <div className="empty-state mono">loading…</div>
  }

  if (!user || user.id !== game.creator_id) {
    return (
      <div className="empty-state">
        <div className="empty-state__tray">🔒</div>
        <h1>This isn't your game to edit</h1>
        <p>Only the creator can edit a game's details.</p>
        {!user && (
          <p style={{ marginTop: 16 }}>
            <button type="button" className="btn btn--serve" onClick={onNeedLogin}>
              Log in
            </button>
          </p>
        )}
      </div>
    )
  }

  if (game.status === 'removed') {
    return (
      <div className="empty-state">
        <div className="empty-state__tray">⚠</div>
        <h1>This game was removed</h1>
        <p>A moderator took it down, so it can't be edited. You can delete it from its page.</p>
        <p style={{ marginTop: 16 }}>
          <Link className="btn btn--ghost" to={`/g/${game.slug}`}>
            Go to the game
          </Link>
        </p>
      </div>
    )
  }

  // A live game (not a working copy) is mid-redirect into its revision.
  if (game.status === 'published' || game.status === 'unpublished') {
    return <div className="empty-state mono">opening editor…</div>
  }

  const applyPreview = () => {
    setPreviewGame({
      ...game,
      title,
      description,
      source_type: sourceType,
      code: sourceType === 'code' ? code : null,
      external_url: sourceType === 'url' ? url : null,
    })
  }

  // The one box accepts a dropped/browsed file too — same handling as Serve-slop:
  // a .zip is unpacked + folded into one HTML; an .html/.txt/.js is read as text;
  // anything else gets a friendly nudge. Never touches title/description (they're
  // already filled when editing).
  const loadSourceFile = async (file: File) => {
    setSourceNotice(null)
    const name = file.name.toLowerCase()
    if (name.endsWith('.zip')) {
      setSourceBundleNote('📦 Unpacking…')
      const res = await inlineZip(file)
      if (!res.ok) {
        setSourceBundleNote(null)
        setSourceNotice(res.message)
        return
      }
      setSource(res.html)
      setSourceFile(file.name)
      setSourceBundleNote(
        `📦 ${file.name} — unpacked ${res.fileCount} files, folded ${
          res.entry.split('/').pop() ?? 'index.html'
        } into one HTML ✓`,
      )
      return
    }
    if (!/\.(html?|txt|js)$/.test(name)) {
      setSourceNotice(
        "That's not an HTML game — paste your code, drop an .html file or a .zip, or paste a link.",
      )
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setSource(String(reader.result ?? ''))
      setSourceFile(file.name)
      setSourceBundleNote(null)
    }
    reader.readAsText(file)
  }

  const onSourceDrop = (e: DragEvent) => {
    e.preventDefault()
    setSourceDrag(false)
    const files = e.dataTransfer.files
    if (!files || files.length === 0) return
    if (files.length > 1) {
      setSourceNotice('Drop one .zip (or a single .html) — loose multi-file folders aren’t supported yet.')
      return
    }
    void loadSourceFile(files[0])
  }

  // Empty the box → the drop / browse overlay comes back, exactly like a fresh
  // Serve-slop box. (Preview keeps showing the old game until "Update preview".)
  const clearSource = () => {
    setSource('')
    setSourceFile(null)
    setSourceBundleNote(null)
    setSourceNotice(null)
  }

  const validate = (): string | null => {
    if (title.trim().length < 1) return 'Give your slop a title.'
    if (description.trim().length < 1) return 'Add a short description.'
    if (genres.length < 1) return 'Pick at least one genre so players can find this.'
    if (sourceType === 'code' && code.trim().length === 0) return 'Paste your game code.'
    if (sourceType === 'url' && !/^https?:\/\/.+/i.test(url.trim()))
      return 'Enter a valid http(s) URL.'
    return null
  }

  const flushSave = async () => {
    try {
      await updateGame(game.id, buildEdits())
    } catch {
      /* last successful auto-save still stands */
    }
  }

  // --- Draft actions -------------------------------------------------------
  const exitDraft = async () => {
    await flushSave()
    navigate(`/@${game.creator?.username ?? ''}`)
  }

  const discardDraft = async () => {
    setBusy('delete')
    setError(null)
    try {
      await deleteGame(game.id)
      navigate(`/@${game.creator?.username ?? ''}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.')
      setBusy(null)
    }
  }

  const serve = async () => {
    const v = validate()
    if (v) {
      setError(v)
      return
    }
    setBusy('serve')
    setError(null)
    try {
      await updateGame(game.id, buildEdits())
      await ensureCover()
      await publishGame(game.id)
      navigate(`/g/${game.slug}`, { state: { justPublished: true } })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not serve. Try again.')
      setBusy(null)
    }
  }

  // --- Working-copy (revision) actions ------------------------------------
  const backToGame = `/g/${parentSlug ?? ''}`

  const publishChanges = async () => {
    const v = validate()
    if (v) {
      setError(v)
      return
    }
    setBusy('publish')
    setError(null)
    try {
      await updateGame(game.id, buildEdits()) // flush latest edits onto the copy
      await ensureCover()
      const liveSlug = await publishRevision(game.id) // promote → parent, drop copy
      navigate(`/g/${liveSlug}`, { state: { justPublished: true } })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not serve your changes. Try again.')
      setBusy(null)
    }
  }

  // Throw the working copy away; the live game was never touched.
  const discardRevision = async () => {
    setBusy('delete')
    setError(null)
    try {
      await deleteGame(game.id)
      navigate(backToGame)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not discard. Try again.')
      setBusy(null)
    }
  }

  // Leave the working copy in place (resume later); flush the latest edit first.
  const exitRevision = async () => {
    await flushSave()
    navigate(backToGame)
  }

  // Toggle an orientation chip on/off (priority-ordered; never empty → Auto).
  const toggleChip = (c: OrientChoice) => {
    lastFramingActionRef.current = Date.now()
    framingTouchedRef.current = true
    setOrientSet((prev) => {
      const next = prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]
      const ordered = ORIENT_PRIORITY.filter((x) => next.includes(x))
      return ordered.length ? ordered : ['auto']
    })
  }

  // The fullscreen-ONLY behavior (raw code games), stored in fov_mode. 'expand' = "Fill the screen"
  // (hand the game the whole window so it lays itself out to fill); 'magnify' = "Keep its shape"
  // (lock its proportions and scale it up as one piece — bars on a differently-shaped screen). Same
  // meaning on every game type. In-page raw rendering is untouched either way. Marks fov touched so
  // the detected default won't clobber it.
  const setFullscreen = (mode: FovMode) => {
    framingTouchedRef.current = true
    fovTouchedRef.current = true
    setFovMode(mode)
  }

  // The in-preview toggle steps through the DECLARED set, so the chosen shape is
  // already present — this just keeps a legacy/auto game's set in sync if not.
  const handlePreviewOrient = (shape: OrientChoice) => {
    setOrientSet((prev) => {
      if (prev.includes(shape) || prev.includes('auto')) return prev
      framingTouchedRef.current = true
      return ORIENT_PRIORITY.filter((x) => [...prev, shape].includes(x))
    })
  }

  // The plain shape word for what Auto resolves to (from the true detected aspect).
  const autoWord = shapeWord(detectedAR).toLowerCase()
  // Don't offer a built-in shape that's redundant with Auto: if Auto already resolves
  // to 16:9, hide the Widescreen chip; if it's already 9:16, hide Portrait. (A page /
  // odd-shape game — Auto is "best fit" — offers both.) Highlighted chips ARE the
  // toggle lineup; no separate text summary.
  const visibleChips = ORIENT_CHIPS.filter((c) =>
    c.key === 'widescreen' ? !isWideAR(detectedAR) : c.key === 'portrait' ? !isPortraitAR(detectedAR) : true,
  )
  // The Custom-size section auto-opens whenever a custom shape is active, so editing a
  // game that already declares one always shows its aspect box.
  const customOpen = showCustom || orientSet.includes('custom')

  // Fullscreen lever — shown for EVERY code game (the creator always gets the choice). Each option
  // means ONE fixed thing on EVERY game type (no per-type inversion — that was the old confusion):
  //   "Fill"       = 'expand'  → hand the game the whole window; it lays itself out to fill.
  //   "Keep shape" = 'magnify' → lock it to its built proportions, scaled up as one piece (a
  //                              differently-shaped screen shows bars on the sides).
  // Only the DEFAULT (which button starts selected) varies by game — see defaultFov.
  const fillFov: FovMode = 'expand'
  const keepFov: FovMode = 'magnify'
  const fillSelected = fovMode === fillFov
  const fullscreenHint = fillSelected
    ? 'Uses the whole window — your game lays itself out to fill the screen.'
    : regime === 'dom'
      ? 'Scales the whole page up as one piece, keeping its proportions.'
      : 'Locks the shape you built and scales it up as one piece; a differently-shaped screen adds bars on the sides, like a phone game on a desktop.'

  // What the player renders: the previewed content with the LIVE framing applied,
  // so picking a mode reframes the box instantly (no iframe re-run).
  const df = displayFields()
  const playerGame: Game = {
    ...previewGame,
    ...df,
    best_player_size: 'auto_fit',
    best_orientation: 'any',
    // Reflect the LIVE framing so picking a shape reframes instantly. Once framing is touched, df
    // carries the baked values (incl. a best-fit 'custom' + frame_w/h, so the editor preview shows
    // the SAME shape players will get); until then fall back to the loaded set / stored aspect.
    orientations: df.orientations ?? serializeOrientations(orientSet),
    frame_w: df.frame_w,
    frame_h: df.frame_h,
    fov_mode: fovMode,
    intervention_level: interventionLevel,
  }

  const testUrl = gameUrl(game.slug)
  const copyTestUrl = async () => {
    try {
      await navigator.clipboard.writeText(testUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard unavailable */
    }
  }

  // --- Thumbnail (cover image) ---------------------------------------------
  const onCropConfirm = async (blob: Blob) => {
    setCropSrc(null)
    setCoverMsg(null)
    setCoverBusy(true)
    try {
      // A creator upload/crop/paste → not an auto frame.
      setCoverUrl(await saveCover(game.id, game.creator_id, blob, false))
      setCoverIsAuto(false)
    } catch {
      setCoverMsg('Could not upload the image. Try again.')
    } finally {
      setCoverBusy(false)
    }
  }

  const removeCover = async () => {
    setCoverBusy(true)
    setCoverMsg(null)
    try {
      await clearCover(game.id)
      setCoverUrl(null)
      setCoverIsAuto(null)
    } catch {
      setCoverMsg('Could not remove the thumbnail. Try again.')
    } finally {
      setCoverBusy(false)
    }
  }

  // At serve, if the creator never set a cover, capture the game's first frame to
  // a static image (the feed renders no live iframes, so every game needs a still).
  // Best-effort: runs the game once in a hidden capturer with WebGL read-back +
  // black-frame rejection; if it can't get a clean frame (URL games, no canvas,
  // stays blank) it leaves the game cover-less → the feed shows the placeholder.
  const ensureCover = async () => {
    if (coverUrl || sourceType !== 'code' || !code.trim()) return
    try {
      const blob = await captureGameCover(code)
      // isAuto = true so the editor knows this is a grabbed frame, not a creator upload.
      if (blob) setCoverUrl(await saveCover(game.id, game.creator_id, blob, true))
    } catch {
      /* no cover — the feed falls back to the placeholder */
    }
  }

  const onCoverDrop = (e: DragEvent) => {
    e.preventDefault()
    setCoverDrag(false)
    const file = e.dataTransfer.files?.[0]
    if (file) loadCoverFile(file)
  }

  const renderThumbnail = () => {
    const hasCover = !!coverUrl
    // Honest, state-aware explainer. Empty: action-first + best-effort (capture can't
    // run for URL games, and not every code game is capturable). Cover present: speak
    // to its PROVENANCE — nudge a replace only when it's an auto frame, never a real
    // upload (coverIsAuto false), with a neutral line for legacy rows (null).
    const explainer = !hasCover
      ? sourceType === 'url'
        ? 'Linked games can’t be auto-captured — add your own, or your card shows a placeholder.'
        : 'Add a cover — or we’ll try to grab a frame at serve (some games can’t be captured).'
      : coverIsAuto === true
        ? 'We grabbed this frame automatically — drop or click to replace it with your own.'
        : coverIsAuto === false
          ? 'Your cover image — drop or click to replace it.'
          : 'Your game’s current cover — drop or click to replace it.'
    return (
      <div className="thumb-control">
        <span className="field-label" style={{ marginBottom: 4 }}>
          Thumbnail
        </span>
        <p className="field-hint" style={{ marginTop: 0 }}>
          {explainer}
        </p>

        <div
          className={`thumb-drop${coverDrag ? ' is-drag' : ''}${hasCover ? ' has-cover' : ''}${
            coverBusy ? ' is-busy' : ''
          }`}
          role="button"
          tabIndex={0}
          aria-label={`${hasCover ? 'Replace' : 'Set'} thumbnail — drop an image or click to browse`}
          onDragOver={(e) => {
            e.preventDefault()
            if (!coverBusy) setCoverDrag(true)
          }}
          onDragLeave={() => setCoverDrag(false)}
          onDrop={onCoverDrop}
          onClick={() => !coverBusy && coverInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              if (!coverBusy) coverInputRef.current?.click()
            }
          }}
        >
          {hasCover ? (
            <>
              <img src={coverUrl} alt="Current thumbnail" />
              {/* Auto frames keep a persistent "replace" hint (it's not the creator's
                  pick); a real upload gets the calmer hover-only veil. */}
              <div className={`thumb-drop__veil${coverIsAuto === true ? ' is-persistent' : ''}`}>
                <span className="thumb-drop__veiltext">Replace</span>
              </div>
            </>
          ) : (
            <div className="thumb-drop__empty">
              <svg
                className="thumb-drop__icon"
                viewBox="0 0 24 24"
                width="26"
                height="26"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="m21 15-5-5L5 21" />
              </svg>
              <div className="thumb-drop__hint">Drop an image</div>
              <div className="thumb-drop__sub mono">or click to browse</div>
            </div>
          )}
          {coverBusy && <div className="thumb-drop__busy mono">Working…</div>}
        </div>

        {hasCover && (
          <div className="thumb-control__row">
            <button
              type="button"
              className="thumb-chip thumb-chip--danger"
              onClick={() => void removeCover()}
              disabled={coverBusy}
            >
              Remove
            </button>
          </div>
        )}

        {!hasCover && (
          <p className="thumb-tip">Or paste a screenshot — press {PASTE_KEY}.</p>
        )}

        {coverMsg && <p className="frame-note frame-note--lock">{coverMsg}</p>}

        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          hidden
          disabled={coverBusy}
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) loadCoverFile(f)
          }}
        />
      </div>
    )
  }

  return (
    <div className="preview-page">
      <div className="preview-head">
        <h1 className="page-title">{isRevision ? 'Editing your game' : 'Your draft'}</h1>
        <span
          className={`save-status save-status--${saveState}`}
          role="status"
          aria-live="polite"
        >
          {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? '⚠ Couldn’t save' : 'Saved ✓'}
        </span>
      </div>
      <p className="page-sub">
        {isRevision ? (
          <>
            ✏️ Private edits to your live game. It stays in the feeds with the current version until
            you press <strong>Serve changes</strong> — test these edits on your phone with the
            link below. Your changes save automatically.
          </>
        ) : (
          <>
            Draft — auto-saved to your profile and kept out of the feeds until you{' '}
            <strong>Serve</strong> it. Preview it, test it on your phone, and tweak below; your
            changes save automatically.
          </>
        )}
      </p>

      <div className="preview-player" ref={setPlayerEl}>
        <GamePlayer
          ref={playerRef}
          game={playerGame}
        sizeMode="auto_fit"
        /* EDITOR-ONLY: detect a raw game's shape/orientation (the public player doesn't),
           so Auto resolves correctly here and we can resolve it concretely for serving. */
        detectShape={sourceType === 'code'}
        onMeasure={(w, h) => void saveNaturalSize(game.id, w, h)}
        onDetect={(label, ar, type, shape) => {
          // Detection is a ONE-SHOT in the editor (the public player never detects). Once we've
          // locked the first settled read, freeze — otherwise re-measuring a reframed DOM game
          // oscillates the detected aspect ⇄ the baked shape and flashes the preview. Provisional
          // reports (URL game, or a raw game still detecting) still flow through until then.
          if (orientResolvedRef.current) return
          setDetected(label)
          setDetectedAR(ar)
          setGameType(type)
          if (shape) setRegime(shape.regime)
          if (type === 'linked' || !shape) return
          // First SETTLED report → lock detection here, then bake (a raw game can't be detected at
          // PLAY time, so freeze the result into concrete stored columns now; otherwise the served
          // game would default to widescreen + the wrong fullscreen behavior).
          orientResolvedRef.current = true
          if (framingTouchedRef.current) return // the creator already chose — leave it alone
          framingTouchedRef.current = true // persist the baked columns even with zero clicks
          detectedDimsRef.current = { w: shape.naturalW, h: shape.naturalH }
          // Bake the type-correct fullscreen default — unless the creator already has a stored or
          // hand-picked Fill/Keep choice (then leave it alone).
          if (!fovWasStoredRef.current && !fovTouchedRef.current) {
            setFovMode(defaultFov(shape.regime, ar, shape.fillsContainer))
          }
          // Resolve the natural shape: a portrait game → a concrete 'portrait' token; a non-standard
          // best-fit shape stays 'auto' in the UI but serializes to 'custom' + frame_w/h at serve
          // (displayFields); a widescreen game just stays 'auto'.
          setOrientSet((prev) =>
            prev.length === 1 && prev[0] === 'auto' && isPortraitAR(ar) ? ['portrait'] : prev,
          )
        }}
        onToggleOrient={handlePreviewOrient}
        />
      </div>

      <div className="edit-cards">
        <div className="edit-card">
          <span className="field-label" style={{ marginBottom: 4 }}>
            Display
          </span>
          {detected === null ? (
            <p className="orient__hint">Reading your game’s shape…</p>
          ) : (
            <>
              {/* SHAPE — the cabinet cycle. Highlighted chips ARE the toggle lineup. */}
              <div className="orient__sec">
                <span className="orient__seclabel">Shape</span>
                <div className="orient__chips" role="group" aria-label="Playable shapes">
                  {visibleChips.map((chip) => {
                    const on = orientSet.includes(chip.key)
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        className={`orient-chip${on ? ' is-on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleChip(chip.key)}
                      >
                        {chip.icon}
                        <span>
                          {chip.label}
                          {chip.key === 'auto' ? ` · ${autoWord}` : ''}
                        </span>
                      </button>
                    )
                  })}
                  {/* Custom joins the SAME row, to the right of the last shape chip, once
                      revealed — it's just another independently-selectable shape, so the
                      player toggle cycles through Auto / Widescreen / Portrait / Custom together. */}
                  {customOpen && (
                    <button
                      type="button"
                      className={`orient-chip${orientSet.includes('custom') ? ' is-on' : ''}`}
                      aria-pressed={orientSet.includes('custom')}
                      onClick={() => toggleChip('custom')}
                    >
                      {CUSTOM_ICON}
                      <span>Custom</span>
                    </button>
                  )}
                </div>
                <div className="orient__adv">
                  <button
                    type="button"
                    className="orient__act"
                    aria-expanded={customOpen}
                    onClick={() => {
                      lastFramingActionRef.current = Date.now()
                      if (customOpen) {
                        // Hide: collapse AND drop the Custom shape — otherwise customOpen stays
                        // true (it's still selected) and the click would do nothing.
                        setShowCustom(false)
                        setOrientSet((prev) => {
                          if (!prev.includes('custom')) return prev
                          framingTouchedRef.current = true
                          const next = prev.filter((x) => x !== 'custom')
                          return next.length ? next : ['auto']
                        })
                      } else {
                        setShowCustom(true)
                      }
                    }}
                  >
                    {customOpen ? 'Hide custom size' : '+ Custom size'}
                  </button>
                  {orientSet.includes('custom') && (
                    <div className="orient__custom">
                      <input
                        className="text-input"
                        type="number"
                        min={1}
                        value={customW}
                        onChange={(e) => {
                          lastFramingActionRef.current = Date.now()
                          framingTouchedRef.current = true
                          setCustomW(Math.max(1, Number(e.target.value) || 1))
                        }}
                        aria-label="Custom width ratio"
                      />
                      <span>:</span>
                      <input
                        className="text-input"
                        type="number"
                        min={1}
                        value={customH}
                        onChange={(e) => {
                          lastFramingActionRef.current = Date.now()
                          framingTouchedRef.current = true
                          setCustomH(Math.max(1, Number(e.target.value) || 1))
                        }}
                        aria-label="Custom height ratio"
                      />
                      <span className="field-hint">ratio</span>
                    </div>
                  )}
                </div>
              </div>
              {/* IN FULLSCREEN — a binary lever, so it's a segmented control (one of two), not
                  multi-select chips. Shown for every code game. Each option means ONE fixed thing on
                  every game type: "Fill" hands the game the whole window; "Keep shape" locks its
                  proportions and scales it as one piece. The line below echoes the plain outcome. */}
              {sourceType === 'code' ? (
                <div className="orient__sec orient__sec--divided">
                  <span className="orient__seclabel">In fullscreen</span>
                  <div className="seg" role="group" aria-label="Fullscreen behavior">
                    <button
                      type="button"
                      className={`seg__btn${fillSelected ? ' is-on' : ''}`}
                      aria-pressed={fillSelected}
                      onClick={() => setFullscreen(fillFov)}
                    >
                      Fill
                    </button>
                    <button
                      type="button"
                      className={`seg__btn${!fillSelected ? ' is-on' : ''}`}
                      aria-pressed={!fillSelected}
                      onClick={() => setFullscreen(keepFov)}
                    >
                      Keep shape
                    </button>
                  </div>
                  <p className="orient__echo">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
                    </svg>
                    <span>{fullscreenHint}</span>
                  </p>
                </div>
              ) : (
                <div className="orient__sec orient__sec--divided">
                  <p className="orient__hint" style={{ margin: 0 }}>
                    Linked games always run as-is — they load from your own site, so GameSlop shows
                    them exactly as they render there and lets them fill the space.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <div className="edit-card">{renderThumbnail()}</div>
      </div>

      <div className="preview-edit">
        <label className="field-label" htmlFor="p-title">
          Title
        </label>
        <input
          id="p-title"
          className="text-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
        />

        <label className="field-label" htmlFor="p-desc">
          Description
        </label>
        <textarea
          id="p-desc"
          className="text-input"
          rows={2}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <label className="field-label">Genres</label>
        <p className="genre-hint">
          Pick up to 3 — the first is the primary. Helps players (and search) find your slop.
        </p>
        <GenrePicker value={genres} onChange={setGenres} />

        <label className="field-label" htmlFor="p-source">
          Your game
        </label>
        <div
          className={`slop-drop ${sourceDrag ? 'is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setSourceDrag(true)
          }}
          onDragLeave={() => setSourceDrag(false)}
          onDrop={onSourceDrop}
        >
          <textarea
            id="p-source"
            className="slop-drop__input code-box"
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setSourceFile(null)
              setSourceBundleNote(null)
              if (sourceNotice) setSourceNotice(null)
            }}
            spellCheck={false}
            rows={12}
            aria-label="Game code or link"
          />

          {source.trim().length === 0 && (
            <div className="slop-drop__overlay">
              <div className="slop-drop__hint">Drop your slop here</div>
              <p className="slop-drop__sub">
                Paste code, paste a link, or drop a file or .zip — we'll sort it out.
              </p>
              <button
                type="button"
                className="slop-drop__browse"
                onClick={() => sourceFileRef.current?.click()}
              >
                or browse files
              </button>
              <div className="slop-drop__cues mono">
                <span>&lt;/&gt; code</span>
                <span>🔗 link</span>
                <span>📦 .html / .zip</span>
              </div>
            </div>
          )}

          <input
            ref={sourceFileRef}
            type="file"
            accept=".html,.htm,.txt,.js,.zip"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void loadSourceFile(f)
              e.target.value = '' // allow re-picking the same file
            }}
          />
        </div>

        {/* Reactive detection line — tells you what we saw (parity with Serve-slop). */}
        {source.trim().length > 0 && (
          <div className={`slop-status slop-status--${kind}`}>
            {sourceBundleNote ? (
              <span>{sourceBundleNote}</span>
            ) : (
              <>
                {sourceFile && <span className="slop-status__file">📄 {sourceFile}</span>}
                {kind === 'url' ? (
                  <span>🔗 Link detected — we'll embed your hosted game.</span>
                ) : (
                  <span>&lt;/&gt; HTML game detected — runs in a locked-down sandbox.</span>
                )}
              </>
            )}
          </div>
        )}

        {sourceNotice && <div className="submit-notice">{sourceNotice}</div>}

        <div className="preview-edit__update">
          <button type="button" className="btn" onClick={applyPreview}>
            ↻ Update preview
          </button>
          {kind === 'code' && source.trim().length > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                // Flush the debounced autosave first (like every other exit) — otherwise a
                // just-pasted edit is dropped on unmount and Studio adopts the stale code.
                void flushSave().then(() => navigate(`/studio?game=${game.slug}`))
              }}
              title="Open this game's kitchen project in Studio and edit it with your own AI model"
            >
              ✨ Edit in Studio
            </button>
          )}
          {source.trim().length > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--danger-text"
              onClick={clearSource}
            >
              Clear code
            </button>
          )}
        </div>
      </div>

      <details className="mobile-test">
        <summary className="mobile-test__summary">
          <span className="mobile-test__title">📱 Test it on your phone</span>
        </summary>
        <p className="field-hint">
          Open it on a phone to check touch controls and screen fit, or send the link to a friend
          for feedback — no login needed to play. Scan the code or copy the link.
        </p>
        <div className="mobile-test__body">
          <div className="mobile-test__qr">
            <QRCodeSVG value={testUrl} size={132} level="M" marginSize={2} />
          </div>
          <div className="mobile-test__link">
            <div className="share-copy">
              <input
                className="text-input"
                readOnly
                value={testUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label={isRevision ? 'Private test link for your edits' : 'Game link'}
              />
              <button type="button" className="btn btn--serve" onClick={() => void copyTestUrl()}>
                {copied ? 'Copied ✓' : 'Copy'}
              </button>
            </div>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={mobileFriendly}
                onChange={(e) => setMobileFriendly(e.target.checked)}
              />
              <span>It works on mobile</span>
            </label>
            <p className="field-hint">
              {isRevision ? (
                <>
                  Tick for the “📱 Mobile friendly” badge — <strong>untick it</strong> if it
                  doesn't play well on a phone. This is a private test link for your edits,
                  separate from your public game URL, which doesn't change until you serve.
                </>
              ) : (
                <>
                  After testing, check this to add a “Mobile friendly” badge — leave it off for
                  desktop-only games.
                </>
              )}
            </p>
          </div>
        </div>
      </details>

      {error && <div className="auth-error">{error}</div>}

      {isRevision ? (
        <div className="preview-publish">
          <div className="preview-publish__actions">
            <button
              type="button"
              className="btn btn--serve"
              onClick={() => void publishChanges()}
              disabled={busy !== null}
            >
              {busy === 'publish' ? 'Serving…' : 'Serve changes'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void exitRevision()}
              disabled={busy !== null}
            >
              Exit
            </button>

            {confirmDelete ? (
              <span className="preview-delete-confirm">
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => void discardRevision()}
                  disabled={busy !== null}
                >
                  {busy === 'delete' ? 'Discarding…' : 'Discard all edits?'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setConfirmDelete(false)}
                  disabled={busy !== null}
                >
                  Keep editing
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="btn btn--ghost btn--danger-text preview-trash"
                onClick={() => setConfirmDelete(true)}
                disabled={busy !== null}
              >
                🗑 Discard changes
              </button>
            )}
          </div>
          <p className="field-hint">
            <strong>Serve changes</strong> updates your live game for everyone, keeping its URL,
            votes, and plays. <strong>Exit</strong> leaves these edits saved to come back to —{' '}
            your game stays live and unchanged either way. <strong>Discard changes</strong> throws
            the edits away.
          </p>
        </div>
      ) : (
        <div className="preview-publish">
          <div className="preview-publish__actions">
            <button
              type="button"
              className="btn btn--serve"
              onClick={() => void serve()}
              disabled={busy !== null}
            >
              {busy === 'serve' ? 'Serving…' : 'Serve Slop'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void exitDraft()}
              disabled={busy !== null}
            >
              Exit
            </button>

            {confirmDelete ? (
              <span className="preview-delete-confirm">
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => void discardDraft()}
                  disabled={busy !== null}
                >
                  {busy === 'delete' ? 'Tossing…' : 'Throw it out for good?'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setConfirmDelete(false)}
                  disabled={busy !== null}
                >
                  Keep it
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="btn btn--ghost btn--danger-text preview-trash"
                onClick={() => setConfirmDelete(true)}
                disabled={busy !== null}
              >
                🗑 Delete draft
              </button>
            )}
          </div>
          <p className="field-hint">
            <strong>Serve Slop</strong> makes it live on GAMESLOP — feeds, leaderboards, and search.{' '}
            <strong>Exit</strong> leaves it in the kitchen on your profile, ready when you come
            back. <strong>Delete draft</strong> throws it in the bin for good.
          </p>
        </div>
      )}

      {cropSrc && (
        <CropModal
          src={cropSrc}
          onCancel={() => setCropSrc(null)}
          onConfirm={(b) => void onCropConfirm(b)}
        />
      )}
    </div>
  )
}

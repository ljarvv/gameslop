import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { GamePlayer } from '../components/GamePlayer'
import { Slopling } from '../components/Slopling'
import { Wordmark } from '../components/Wordmark'
import { getOrCreateRevision, submitGame, updateGame } from '../lib/games'
import { invalidatePageSnapshot } from '../lib/feedCache'
import { KEEP_VERSIONS, addVersion, fetchVersion } from '../lib/studio/versions'
import type { Game } from '../lib/types'
import { PROVIDERS, detectProviderId, getProvider } from '../lib/studio/providers'
import { listModels } from '../lib/studio/models'
import { getKey, getPrefs, setKey, setPrefs } from '../lib/studio/keys'
import {
  MENU,
  PROVIDER_MARK,
  menuEntryFor,
  resolveMenuEntry,
  type MenuEntry,
} from '../lib/studio/menu'
import {
  createProject,
  deleteProject,
  fetchOpenRevisionFor,
  fetchOwnGameById,
  fetchOwnGameBySlug,
  fetchPlayableGameBySlug,
  fetchProjectGameStates,
  findProjectByGame,
  linkProjectGame,
  listProjects,
  saveProject,
  type ProjectGameState,
  type StudioProjectRow,
} from '../lib/studio/projects'
import { streamCompletion, type ImageInput } from '../lib/studio/client'
import {
  clearSnapshots,
  getSnapshot,
  migrateLocalSnapshots,
  pushSnapshot,
  snapshotAts,
} from '../lib/studio/history'
import {
  FULL_DOC_LIMIT,
  STUDIO_SYSTEM_PROMPT,
  applyEditReply,
  buildCreatePrompt,
  buildEditPrompt,
  extractHtml,
  extractPatches,
  extractSummary,
  type OrientationTarget,
} from '../lib/studio/contract'

// GameSlop Studio — the BYOK "cursed game-making cockpit". A first vertical slice:
// prompt any provider's model -> stream a self-contained HTML game -> live sandbox
// preview with error capture -> "Send to Serve" hands off to the existing /preview
// draft flow. Reachable at /studio (header entry wiring is a separate step).

interface Msg {
  role: 'user' | 'studio'
  text: string
  bad?: boolean
  // Present on a studio reply that actually produced a game (a version): the instruction that
  // made it (its presence is what marks the message as a version-rail row), a ms timestamp,
  // and its kind ('import' = code picked up from the arcade / a remix seed).
  at?: number
  prompt?: string
  kind?: 'create' | 'edit' | 'import'
  // The durable studio_versions row id for this version — lets the rail Restore it on ANY
  // device (stamped once the fire-and-forget insert lands; absent = local-snapshot only).
  vid?: string
  // Small persisted thumbnails of any images the user attached to this turn (clickable → lightbox).
  thumbs?: string[]
  // The AI-authored changelog (title + bullets) parsed from the model's reply — shown as a card
  // with checkmarks, like the mockup. Absent → the plain `text` is shown instead.
  summary?: { title: string; bullets: string[] }
  // Load-time error context captured by the post-build health check — renders a one-click
  // "Fix these errors" action on this message.
  fixCtx?: string
  // Set on a double patch-miss failure: the original instruction, offered back as a
  // one-click "rebuild the whole file" action (small files only).
  rebuild?: string
}

// A saved project's lifecycle state, derived from its linked game's status (or "In progress"
// when it has never been turned into a draft). Drives the badge in the bar and on each card.
type ProjStateKey = 'progress' | 'draft' | 'served' | 'unlisted' | 'removed'
interface ProjState {
  key: ProjStateKey
  label: string
}
function projStateOf(p: StudioProjectRow, games: Record<string, ProjectGameState>): ProjState {
  const g = p.game_id ? games[p.game_id] : undefined
  if (!g) return { key: 'progress', label: 'In progress' }
  switch (g.status) {
    case 'published':
      return { key: 'served', label: 'Served' }
    case 'unpublished':
      return { key: 'unlisted', label: 'Unlisted' }
    case 'removed':
      return { key: 'removed', label: 'Removed' }
    default:
      return { key: 'draft', label: 'Draft' }
  }
}

// Ordering for the hub's "State" sort — served games first, removed last.
const STATE_RANK: Record<ProjStateKey, number> = { served: 0, draft: 1, unlisted: 2, progress: 3, removed: 4 }

// How a version row's kind reads in the workspace's version rail.
const VERSION_KIND_LABEL: Record<string, string> = {
  create: 'built',
  edit: 'edit',
  import: 'picked up',
}

// What the DB keeps of a transcript: the newest 40 messages PLUS — always — the newest
// KEEP_VERSIONS version-bearing messages. Without the second set, an error-heavy chat
// (failed builds burn two non-version messages each) could trim restorable versions out
// of the rail while their durable rows sit unreachable (adversarial-review find).
function persistedMessages(msgs: Msg[]): Msg[] {
  const keep = new Set<Msg>(msgs.slice(-40))
  for (const m of msgs.filter((x) => x.role === 'studio' && x.prompt).slice(-KEEP_VERSIONS)) keep.add(m)
  return msgs.filter((m) => keep.has(m))
}

// "41k" / "2.1k" / "830" — the console cost line's compact token formatter.
const fmtTok = (n: number): string =>
  n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n))

function timeAgo(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000)
  if (s < 45) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

// Studio console entries. 'studio' = Studio's own lifecycle lines (generating / built / reloaded);
// the rest are forwarded from the sandboxed game by the errorBeacon shim.
type LogLevel = 'error' | 'warn' | 'info' | 'log' | 'studio'
interface LogEntry {
  level: LogLevel
  message: string
  at: number
}
const LOG_TAG: Record<LogLevel, string> = {
  error: 'ERROR',
  warn: 'WARN',
  info: 'INFO',
  log: 'LOG',
  studio: 'STUDIO',
}
function fmtClock(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

// The search-shortcut label, honest per platform (the handler accepts both keys either way).
const KBD_SEARCH = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform)
  ? '⌘K'
  : 'Ctrl K'

// A friendly wall-clock time for a chat turn ("10:31 AM"), matching the mockup.
function fmtTime(ms: number): string {
  const d = new Date(ms)
  let h = d.getHours()
  const ampm = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`
}

// A pending/attached file in the composer. Images become vision input; text/code files are
// folded into the prompt. thumbUrl (a small webp) is what shows in chat + the lightbox and is
// the only part persisted; sendData (a larger base64) is in-memory only, sent then discarded.
interface Attachment {
  id: string
  name: string
  kind: 'image' | 'text'
  status: 'loading' | 'ready' | 'error'
  mime?: string
  sendData?: string // base64 (no data: prefix) of the send-size image
  thumbUrl?: string // small data-URL for chat + lightbox (persisted)
  text?: string // text-file contents
  error?: string
}

const TEXT_EXT = /\.(txt|html?|jsx?|tsx?|json|css|md|csv|svg|xml)$/i
const MAX_ATTACHMENTS = 6

function isTextFile(f: File): boolean {
  return f.type.startsWith('text/') || TEXT_EXT.test(f.name)
}

function randomId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `a${Date.now()}${Math.round(Math.random() * 1e6)}`
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

/** Draw the image scaled to fit maxDim and encode it. Falls back to JPEG where webp isn't
 *  supported by the browser's canvas encoder. Returns a data URL + its real mime. */
function encodeScaled(img: HTMLImageElement, maxDim: number, quality: number): { dataUrl: string; mime: string } {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
  const w = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale))
  const h = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#12150c'
    ctx.fillRect(0, 0, w, h) // flatten any transparency onto the app bg
    ctx.drawImage(img, 0, 0, w, h)
  }
  let dataUrl = canvas.toDataURL('image/webp', quality)
  if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', quality)
  const mime = dataUrl.slice(5, dataUrl.indexOf(';'))
  return { dataUrl, mime }
}

/** Downscale a picked image into a send-size copy (for the model) + a small thumb (for chat). */
async function processImage(file: File): Promise<{ mime: string; sendData: string; thumbUrl: string }> {
  const img = await loadImage(file)
  const send = encodeScaled(img, 1536, 0.82)
  const thumb = encodeScaled(img, 480, 0.62)
  return {
    mime: send.mime,
    sendData: send.dataUrl.slice(send.dataUrl.indexOf(',') + 1),
    thumbUrl: thumb.dataUrl,
  }
}

function deriveTitle(prompt: string): string {
  const t = prompt.replace(/\s+/g, ' ').trim().slice(0, 48)
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Untitled slop'
}

function loadDraft(): { title: string; html: string } {
  try {
    const s = localStorage.getItem('gameslop.studio.draft')
    if (s) return JSON.parse(s)
  } catch {
    /* ignore */
  }
  return { title: '', html: '' }
}

// The resizable-pane layout (chat column width, patch-history height, console height) is
// remembered across sessions. histHeight null = the auto ~3-row default (grows to content, caps).
const LAYOUT_KEY = 'gameslop.studio.layout'
function loadLayout(): { chatWidth?: number; histHeight?: number; consoleHeight?: number } {
  try {
    const s = localStorage.getItem(LAYOUT_KEY)
    if (s) return JSON.parse(s)
  } catch {
    /* ignore */
  }
  return {}
}

// A guest's unsaved game is flagged "promotable" (with a timestamp) so it survives the LOGIN
// PAGE-RELOAD and becomes a project on the other side. A stale flag (older than a day) is
// ignored, so a leftover scratch on a shared machine never promotes into someone else's account.
const PENDING_KEY = 'gameslop.studio.pending'
function isPendingPromote(): boolean {
  try {
    const s = localStorage.getItem(PENDING_KEY)
    if (!s) return false
    const at = (JSON.parse(s) as { at?: number }).at
    return typeof at === 'number' && Date.now() - at < 24 * 60 * 60 * 1000
  } catch {
    return false
  }
}
function markPendingPromote() {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ at: Date.now() }))
  } catch {
    /* ignore */
  }
}
function clearPendingPromote() {
  try {
    localStorage.removeItem(PENDING_KEY)
  } catch {
    /* ignore */
  }
}

export function StudioPage({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { user, profile, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const prefs = getPrefs()
  const draft = loadDraft()

  // --- provider / key (BYOK, browser-only) — THE ACTIVE SELECTION ----------
  // What run() cooks with: {providerId, model, baseUrl}. The active key is DERIVED from the
  // key store, never staged — so a half-typed or cancelled key edit can never leak into a
  // live generation (this replaced the transactional settings drawer + its whole bug class).
  const [providerId, setProviderId] = useState(prefs?.providerId ?? PROVIDERS[0].id)
  const provider = getProvider(providerId)
  const [model, setModel] = useState(prefs?.model ?? provider.defaultModel)
  const [baseUrl, setBaseUrl] = useState(prefs?.baseUrl ?? '')
  // Bumped on every key add/remove so key-derived values re-read localStorage.
  const [keyVersion, setKeyVersion] = useState(0)
  const storeKey = useCallback((pid: string, key: string) => {
    setKey(pid, key)
    setKeyVersion((v) => v + 1)
  }, [])
  const apiKey = useMemo(
    () => getKey(providerId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providerId, keyVersion],
  )
  // THE MENU — the model+keys picker popover anchored on the composer chip. Two tabs:
  // 'models' (pick who cooks) and 'keys' (bring your own AI — paste + per-provider slots).
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuTab, setMenuTab] = useState<'models' | 'keys'>('models')
  // Measured at open: the popover grows upward from the composer, so its height budget is
  // whatever room sits above the compose box (patch history / short laptops shrink it).
  const [menuMaxH, setMenuMaxH] = useState(560)
  // KEYS TAB — the one paste box (detect prefix → verify live → store), plus its status.
  // Separate from the active key: pasting here never disturbs what you're cooking with until
  // a verify SUCCEEDS. keyForce = a manually chosen provider when the prefix isn't recognized.
  const [keyPaste, setKeyPaste] = useState('')
  type KeyStatus = { kind: 'idle' | 'checking' | 'ok' | 'bad' | 'ask'; providerId?: string; count?: number; label?: string }
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ kind: 'idle' })
  const keyPasteTimer = useRef<number | undefined>(undefined)
  const keyPasteInputRef = useRef<HTMLInputElement | null>(null)
  // A locked model the user tapped "connect" on: when its provider's key verifies, select it
  // (the funnel completes itself).
  const pendingEntryRef = useRef<MenuEntry | null>(null)
  // Custom OpenAI-compatible endpoint (base URL + key + model): its verify spinner + errors.
  const [detecting, setDetecting] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [customKey, setCustomKey] = useState(() => getKey('custom'))
  // The custom endpoint's model id is ISOLATED from the active `model` state — reusing the
  // global one let focusing this field blank a non-custom active model (review find). Seeded
  // from prefs only when custom is already the active provider.
  const [customModel, setCustomModel] = useState(() =>
    getPrefs()?.providerId === 'custom' ? getPrefs()?.model ?? '' : '',
  )
  const [customError, setCustomError] = useState<string | null>(null)
  // True once the user has consented to connect an endpoint we COULDN'T verify — so a bad
  // custom key is never silently made the live selection (review find); it takes an explicit
  // second "Connect anyway" click.
  const [customForce, setCustomForce] = useState(false)
  const verifySeqRef = useRef(0)
  // True once the user deliberately picks a model — stops us auto-upgrading it to the newest
  // flagship on load. A stale AUTO-pick (no flag) always re-defaults to the best available.
  const modelPinnedRef = useRef(prefs?.modelPinned ?? false)

  // --- project -------------------------------------------------------------
  const [title, setTitle] = useState(draft.title)
  const [prompt, setPrompt] = useState('')
  const [orientation, setOrientation] = useState<OrientationTarget>('either')
  const [currentHtml, setCurrentHtml] = useState(draft.html)
  const [messages, setMessages] = useState<Msg[]>([])
  const [busy, setBusy] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [consoleTab, setConsoleTab] = useState<'console' | 'problems'>('console')
  // Patch timestamps that have a restorable local snapshot (drives the Restore buttons).
  const [snapAts, setSnapAts] = useState<Set<number>>(new Set())
  const [codeOpen, setCodeOpen] = useState(false)
  // Composer attachments (images/files), the drag-over highlight, and the image lightbox.
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  // Workspace layout: the chat panel and the console both collapse to give the game preview the
  // maximum area (Studio needs the full widescreen, unlike the main site's narrow content column).
  const [chatOpen, setChatOpen] = useState(true)
  const [consoleOpen, setConsoleOpen] = useState(false)
  // Resizable panes — drag the dividers. chatWidth = chat-column width; histHeight = patch-history
  // height (null → the auto ~3-row default); consoleHeight = console height. Persisted.
  const [chatWidth, setChatWidth] = useState<number>(() => loadLayout().chatWidth ?? 440)
  const [histHeight, setHistHeight] = useState<number | null>(() => loadLayout().histHeight ?? null)
  const [consoleHeight, setConsoleHeight] = useState<number>(() => loadLayout().consoleHeight ?? 166)
  // Chat panel tabs (AI Copilot / Notes) + the per-project notes scratchpad (localStorage-backed).
  const [chatTab, setChatTab] = useState<'chat' | 'notes'>('chat')
  const [notes, setNotes] = useState('')
  const notesKeyRef = useRef('gameslop.studio.notes.local')
  const [flash, setFlash] = useState<string | null>(null)
  const [serving, setServing] = useState(false)
  const [previewKey, setPreviewKey] = useState(0)
  // Saved projects (logged-in only). projectId null = anonymous local working copy, or a
  // signed-in session that hasn't produced a game yet.
  const [projectId, setProjectId] = useState<string | null>(null)
  // Live mirror for async .then guards (the promote-on-login insert resolves late and must
  // never yank the selection away from a project the door just opened).
  const projectIdRef = useRef<string | null>(null)
  projectIdRef.current = projectId
  // Live busy mirror for async guards that resolve after a click-time capture (restorePatch).
  const busyRef = useRef(false)
  busyRef.current = busy
  // Bumped whenever the workspace is wiped or swapped (resetEditor / loadProject) — run()'s
  // switch-guard compares epochs, catching the null→null "New project mid-stream" case that
  // a projectId comparison alone can't see (adversarial-review find).
  const runEpochRef = useRef(0)
  const [projects, setProjects] = useState<StudioProjectRow[]>([])
  // Each linked game's live status → powers the In progress / Draft / Served badges.
  const [projectGames, setProjectGames] = useState<Record<string, ProjectGameState>>({})
  // Navigation: the collapsible rail, which screen the main area shows (game workspace or
  // the full-page games hub), and the ⌘K search palette. Clicking a project ANYWHERE goes
  // straight into the workspace — its history lives in the version rail, not a page.
  const [view, setView] = useState<'workspace' | 'hub'>('workspace')
  const [railOpen, setRailOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('') // ⌘K palette text
  const [hubQuery, setHubQuery] = useState('') // games-hub grid filter
  const [hubSort, setHubSort] = useState<'updated' | 'name' | 'state'>('updated')
  const [menuId, setMenuId] = useState<string | null>(null) // which card's ⋮ menu is open
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [histOpen, setHistOpen] = useState(true)
  // Cross-device DB sync status (so we never show a false "Saved").
  const [synced, setSynced] = useState<'saved' | 'saving' | 'error'>('saved')

  const abortRef = useRef<AbortController | null>(null)
  const loadedRef = useRef(false)
  const ensureRef = useRef(false)
  // One-shot guard for the /studio?game=<slug> door (the arcade→Studio round-trip),
  // plus a once-only login nudge for the guest case (the door resumes from a stash).
  const gameEntryRef = useRef(false)
  const doorNudgedRef = useRef(false)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  // Panes measured at drag-start so a resize begins from the current rendered size.
  const chatRef = useRef<HTMLDivElement | null>(null)
  // The composer box — anchor for THE MENU popover + its click-outside close.
  const composeRef = useRef<HTMLDivElement | null>(null)
  const histRef = useRef<HTMLDivElement | null>(null)
  const consoleRef = useRef<HTMLDivElement | null>(null)
  // Marks work worth promoting to a project vs a stale scratch. Seeded TRUE when a RECENT guest
  // scratch was flagged for promotion (isPendingPromote) so the promote survives the login
  // page-reload; also set live in run() on a guest generation. A months-old scratch stays false.
  const freshLocalRef = useRef(isPendingPromote() && !!draft.html.trim())
  const lastUserRef = useRef<string | null | undefined>(undefined)

  // The synthetic Game fed to the SAME GamePlayer the arcade uses, so Studio's preview
  // shares the framing engine + toggles exactly. Raw passthrough in-page (the game frames
  // itself — no GameSlop letterbox); detection (detectShape) drives the orientation toggle.
  const studioGame = useMemo<Game>(
    () => ({
      id: 'studio-preview',
      creator_id: '',
      title: title || 'Studio preview',
      slug: '',
      description: '',
      genres: [],
      cover_url: null,
      cover_is_auto: null,
      source_type: 'code',
      code: currentHtml,
      external_url: null,
      status: 'draft',
      best_player_size: 'auto_fit',
      device_optimization: null,
      best_orientation: 'any',
      orientations: null,
      fov_mode: 'expand',
      intervention_level: 'raw',
      frame_overrides: null,
      natural_width: null,
      natural_height: null,
      frame_w: null,
      frame_h: null,
      previewed_at: null,
      published_at: null,
      created_at: '',
      updated_at: '',
      revises: null,
    }),
    [currentHtml, title],
  )

  // Fetch the live game status for every project that's been drafted/served, so the dashboard
  // and bar badges reflect reality (Draft vs Served vs In progress). Stable — safe in effects.
  const refreshProjectStates = useCallback(async (list: StudioProjectRow[]) => {
    const ids = list.map((p) => p.game_id).filter((x): x is string => !!x)
    const fresh = ids.length ? await fetchProjectGameStates(ids) : {}
    // Merge, don't replace — a slow response must not wipe states another path just wrote
    // (fetched ids still refresh via the spread override).
    setProjectGames((prev) => ({ ...prev, ...fresh }))
  }, [])

  // The chat turns that actually produced a game (builds, edits, imports), numbered
  // oldest→newest — the VERSION RAIL. This is the one version history: every row is a
  // restorable checkpoint (durable via its `vid`, or this device's local snapshot).
  const patches = useMemo(
    () => messages.filter((m) => m.role === 'studio' && m.prompt).map((m, i) => ({ ...m, n: i + 1 })),
    [messages],
  )
  // Inline version numbers (message index → N) for the "Version #N" footer on each AI turn.
  const patchNoByIndex = useMemo(() => {
    const map: Record<number, number> = {}
    let n = 0
    messages.forEach((m, i) => {
      if (m.role === 'studio' && m.prompt) map[i] = ++n
    })
    return map
  }, [messages])

  // Append a Studio lifecycle line to the console (generating / built / reloaded). Stable.
  const logStudio = useCallback((message: string) => {
    setLogs((prev) => [...prev.slice(-149), { level: 'studio', message, at: Date.now() }])
  }, [])

  // Which versions have a restorable local snapshot — re-read whenever the project or the
  // transcript changes (a new generation just wrote one; loading a project swaps the store).
  useEffect(() => {
    setSnapAts(snapshotAts(projectId))
  }, [projectId, messages])

  // Roll the game back to an earlier version. The DURABLE row (vid → studio_versions) is
  // tried first so Restore works on any device; this device's local snapshot is the offline/
  // pre-migration fallback. The result becomes the current working copy (autosaves + reloads
  // the preview); regenerating from there just appends a new version. Non-destructive — the
  // state you leave is itself a version.
  const restorePatch = async (p: Msg & { n: number }) => {
    const startedProject = projectIdRef.current
    let code: string | null = null
    if (p.vid) code = (await fetchVersion(p.vid))?.code ?? null
    if (projectIdRef.current !== startedProject) return // switched projects mid-fetch — drop it
    if (busyRef.current) {
      // A build started while the version was fetching — landing the restore now would be
      // silently overwritten by the build (which was based on the pre-restore code anyway).
      setFlash('A build is streaming — restore again once it finishes.')
      return
    }
    if (!code && p.at != null) code = getSnapshot(projectId, p.at)
    if (!code) {
      setFlash("That version isn't saved anymore.")
      return
    }
    setCurrentHtml(code)
    logStudio(`Restored version #${p.n}`)
    setFlash(`Restored to version #${p.n}.`)
  }

  // Pointer-drag a divider to resize a pane. Measures the pane's CURRENT size at grab (so the
  // auto-height patch panel resizes smoothly from where it is) then writes an explicit size.
  // While dragging we disable iframe pointer events so the sandboxed game can't swallow the move.
  const startResize = useCallback(
    (
      e: React.PointerEvent,
      ref: React.RefObject<HTMLDivElement | null>,
      axis: 'x' | 'y',
      set: (n: number) => void,
      min: number,
      max: number,
      invert = false,
    ) => {
      e.preventDefault()
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const startSize = axis === 'x' ? rect.width : rect.height
      const startPos = axis === 'x' ? e.clientX : e.clientY
      const onMove = (ev: PointerEvent) => {
        const cur = axis === 'x' ? ev.clientX : ev.clientY
        const delta = (cur - startPos) * (invert ? -1 : 1)
        set(Math.min(max, Math.max(min, Math.round(startSize + delta))))
      }
      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        document.body.style.cursor = ''
        document.body.classList.remove('st-resizing')
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
      document.body.classList.add('st-resizing')
    },
    [],
  )

  // --- attachments (image + file, paste + drop) ----------------------------
  const removeAttachment = (id: string) =>
    setAttachments((prev) => prev.filter((a) => a.id !== id))

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files)
    for (const file of list) {
      const isImg = file.type.startsWith('image/')
      if (!isImg && !isTextFile(file)) {
        setFlash(`Can't attach "${file.name}" — attach an image or a text/code file.`)
        continue
      }
      const id = randomId()
      let overflow = false
      setAttachments((prev) => {
        if (prev.length >= MAX_ATTACHMENTS) {
          overflow = true
          return prev
        }
        return [...prev, { id, name: file.name, kind: isImg ? 'image' : 'text', status: 'loading' }]
      })
      if (overflow) {
        setFlash(`You can attach up to ${MAX_ATTACHMENTS} files at once.`)
        continue
      }
      try {
        if (isImg) {
          const { mime, sendData, thumbUrl } = await processImage(file)
          setAttachments((prev) =>
            prev.map((a) => (a.id === id ? { ...a, status: 'ready', mime, sendData, thumbUrl } : a)),
          )
        } else {
          const text = (await file.text()).slice(0, 20000)
          setAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, status: 'ready', text } : a)))
        }
      } catch {
        setAttachments((prev) =>
          prev.map((a) => (a.id === id ? { ...a, status: 'error', error: 'Could not read this file' } : a)),
        )
      }
    }
  }

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void addFiles(e.target.files)
    e.target.value = '' // let the same file be re-picked
  }

  const onPasteCompose = (e: React.ClipboardEvent) => {
    const imgs: File[] = []
    for (const item of Array.from(e.clipboardData?.items ?? [])) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile()
        if (f) imgs.push(f)
      }
    }
    if (imgs.length) {
      e.preventDefault()
      void addFiles(imgs)
    }
  }

  const onDropCompose = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer?.files?.length) void addFiles(e.dataTransfer.files)
  }

  // Keep the OPEN project's in-memory row current with the live workspace. Everything that
  // navigates (rail recents, ⌘K, hub cards, the project page, Remix) reads the `projects`
  // array — if this row froze at its last fetch, "Continue cooking" would rehydrate stale
  // code/chat over live work and the autosave would persist the regression (review F1).
  useEffect(() => {
    if (!projectId) return
    setProjects((prev) =>
      prev.map((x) => (x.id === projectId ? { ...x, title, code: currentHtml, messages } : x)),
    )
  }, [projectId, title, currentHtml, messages])

  // Always keep the LOCAL working copy current (the pop-out scratch theater reads it,
  // and it's the anonymous fallback). Browser-only.
  useEffect(() => {
    try {
      localStorage.setItem('gameslop.studio.draft', JSON.stringify({ title, html: currentHtml }))
    } catch {
      /* ignore */
    }
  }, [title, currentHtml])

  // Persist the resizable-pane layout so a dragged divider sticks across reloads.
  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({ chatWidth, histHeight, consoleHeight }))
    } catch {
      /* ignore */
    }
  }, [chatWidth, histHeight, consoleHeight])

  // Signed-in WITH a project → save to the DB (cross-device, survives a cache clear).
  // Split so a title keystroke never rewrites the multi-MB code column.
  //  · Metadata (cheap): title / orientation / model.
  useEffect(() => {
    if (!user || !projectId) return
    const t = setTimeout(() => {
      void saveProject(projectId, { title, orientationTarget: orientation, model })
    }, 800)
    return () => clearTimeout(t)
  }, [user, projectId, title, orientation, model])

  //  · Payload (heavy): the game code + chat. Guards size, trims chat, and tracks a REAL
  //    sync status so the UI never claims "Saved" when a save actually failed.
  useEffect(() => {
    if (!user || !projectId) return
    if (currentHtml.length > 4_000_000) {
      setSynced('error')
      setFlash('This game is too big to save (over ~4 MB). Trim it before it can sync.')
      return
    }
    setSynced('saving')
    const t = setTimeout(() => {
      void saveProject(projectId, { code: currentHtml, messages: persistedMessages(messages) }).then(
        (ok) => setSynced(ok ? 'saved' : 'error'),
      )
    }, 1200)
    return () => clearTimeout(t)
  }, [user, projectId, currentHtml, messages])

  // Flush any pending edits to the CURRENT project before switching/clearing, so the 1s
  // autosave debounce can never drop the last change when you jump projects.
  const flushCurrent = () => {
    if (user && projectId) {
      void saveProject(projectId, {
        title,
        code: currentHtml,
        orientationTarget: orientation,
        model,
        messages: persistedMessages(messages),
      })
    }
  }

  const loadProject = (p: StudioProjectRow) => {
    if (projectId === p.id) {
      // Already the open project — just surface the workspace. Rehydrating from the row
      // here would regress live state to a snapshot (review F1); the mirror effect keeps
      // the row current, but skipping is belt-and-braces AND preserves logs/scroll.
      setView('workspace')
      setSearchOpen(false)
      setMenuId(null)
      return
    }
    // Never let an in-flight generation land in the wrong project (review F3) — the run()
    // switch-guard drops the result too; aborting also stops the token spend.
    abortRef.current?.abort()
    runEpochRef.current++
    flushCurrent()
    freshLocalRef.current = false // this content is the project's, not fresh-local-to-promote
    clearPendingPromote()
    setProjectId(p.id)
    setTitle(p.title)
    setCurrentHtml(p.code)
    setMessages(Array.isArray(p.messages) ? (p.messages as Msg[]) : [])
    setOrientation((p.orientation_target as OrientationTarget) || 'either')
    if (p.model) setModel(p.model)
    setLogs([])
    setPrompt('')
    setSynced('saved')
    notesKeyRef.current = 'gameslop.studio.notes.' + p.id
    try {
      setNotes(localStorage.getItem(notesKeyRef.current) ?? '')
    } catch {
      setNotes('')
    }
    // Refresh the linked game's live status (the deleted overview page used to do this on
    // open) so the state badge + serve-button label are current the moment you land here.
    if (p.game_id) {
      void fetchProjectGameStates([p.game_id]).then((m) =>
        setProjectGames((prev) => ({ ...prev, ...m })),
      )
    }
    setView('workspace')
    setSearchOpen(false)
    setMenuId(null)
  }

  // Reset per-account state when the signed-in identity changes (sign out/in as another
  // account in the same mounted page), so one account never sees another's projects and the
  // load/ensure guards re-arm. Skips the very first run so a guest→login isn't disrupted.
  useEffect(() => {
    const uid = user?.id ?? null
    if (lastUserRef.current === undefined) {
      lastUserRef.current = uid
      return
    }
    if (lastUserRef.current === uid) return
    lastUserRef.current = uid
    loadedRef.current = false
    ensureRef.current = false
    setProjects([])
    setProjectGames({})
    setProjectId(null)
  }, [user?.id])

  // On sign-in: load the creator's projects. Adopt the most-recent one UNLESS there's fresh
  // work made in THIS session (which gets promoted instead — see the next effect). Crucially
  // this uses freshLocalRef, NOT currentHtml, so a STALE localStorage scratch from a previous
  // anonymous session never blocks loading the user's real latest project.
  useEffect(() => {
    if (!user || loadedRef.current) return
    loadedRef.current = true
    // A /studio?game= or ?remix= door is in flight (live param or the post-login stash) —
    // load the list but let the door pick the project.
    const params = new URLSearchParams(window.location.search)
    let enteringGame = params.has('game') || params.has('remix')
    try {
      enteringGame = enteringGame || !!sessionStorage.getItem('gameslop.studio.door')
    } catch {
      /* ignore */
    }
    void listProjects(user.id)
      .then((list) => {
        // Merge, don't replace: the door (or the promote insert) may have added/linked a
        // project while this request was in flight — a wholesale replace could drop it or
        // regress its fresh game_id link, mislabeling the serve button.
        setProjects((prev) => {
          const prevById = new Map(prev.map((p) => [p.id, p]))
          const listIds = new Set(list.map((p) => p.id))
          const merged = list.map((p) => {
            const mine = prevById.get(p.id)
            return mine?.game_id && !p.game_id ? { ...p, game_id: mine.game_id } : p
          })
          return [...prev.filter((p) => !listIds.has(p.id)), ...merged]
        })
        void refreshProjectStates(list)
        if (!projectId && !freshLocalRef.current && list.length && !enteringGame) loadProject(list[0])
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // Ensure a signed-in session whose game was MADE THIS SESSION is backed by a project — this
  // both PROMOTES anonymous local work at login and persists a logged-in creator's first
  // generation. The freshLocalRef guard is what stops a stale scratch becoming a junk project.
  useEffect(() => {
    if (!user || projectId || !currentHtml.trim() || !freshLocalRef.current || ensureRef.current) return
    ensureRef.current = true
    void createProject(user.id, {
      title,
      code: currentHtml,
      orientationTarget: orientation,
      model,
      messages,
    })
      .then((p) => {
        migrateLocalSnapshots(p.id)
        // The FIRST build predates the project row (it's what caused this promote), so
        // run() couldn't record it — without this, every history starts at its second
        // build (review F2). Version #1, kind 'create'. Stamp its row id onto the newest
        // patch message so the rail can restore it durably — but only if this promoted
        // project is still the open one (the door may have yanked the selection).
        void addVersion(user.id, p.id, {
          code: currentHtml,
          prompt: messages.find((m) => m.role === 'user')?.text ?? null,
          kind: 'create',
          summary: null,
          model: model || null,
        }).then((meta) => {
          if (!meta || projectIdRef.current !== p.id) return
          setMessages((prev) => {
            const last = [...prev].reverse().find((m) => m.role === 'studio' && m.prompt)
            if (last) return last.vid ? prev : prev.map((m) => (m === last ? { ...m, vid: meta.id } : m))
            // A guest's CHAT doesn't survive the login reload (only title+code do) — seed
            // one version row so the rail shows the durable v1 instead of nothing
            // (adversarial-review find).
            return [
              ...prev,
              {
                role: 'studio' as const,
                text: 'Picked up the game you built before logging in — cook on from here.',
                at: Date.now(),
                prompt: 'Your game, picked up at login',
                kind: 'create' as const,
                vid: meta.id,
              },
            ]
          })
        })
        // Carry the guest's local notes onto the new project.
        try {
          const ln = localStorage.getItem('gameslop.studio.notes.local')
          if (ln) localStorage.setItem('gameslop.studio.notes.' + p.id, ln)
        } catch {
          /* ignore */
        }
        setProjects((prev) => [p, ...prev.filter((x) => x.id !== p.id)])
        clearPendingPromote()
        // The door may have opened a project while this insert was in flight — never yank
        // the active selection out from under it (the promoted scratch stays in the list,
        // its content was captured at insert time).
        if (projectIdRef.current) return
        notesKeyRef.current = 'gameslop.studio.notes.' + p.id
        setProjectId(p.id)
        setFlash('Saved to your account ✓')
      })
      .catch(() => {})
      .finally(() => {
        ensureRef.current = false
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, projectId, currentHtml])

  // THE DOOR (arcade→Studio): /studio?game=<slug> opens the game's kitchen project —
  // reopening the existing one (chat history intact) or creating one seeded from the game.
  // Round-trip rules: the game's CURRENT code wins on entry (an open working copy is the
  // freshest); a working copy's slug resolves to its PARENT for project identity.
  const openGameInStudio = async (slug: string, uid: string) => {
    const g = await fetchOwnGameBySlug(slug)
    if (!g || g.creator_id !== uid) {
      setFlash("Couldn't open that game — it may not be yours to cook.")
      return
    }
    if (g.source_type !== 'code') {
      setFlash('Only code games can be cooked in Studio — this one embeds a link.')
      return
    }
    if (!g.code) {
      setFlash("That game doesn't have any code to cook yet.")
      return
    }
    let identity = g
    let freshCode = g.code
    let sourceAt = g.updated_at
    if (g.revises) {
      const parent = await fetchOwnGameById(g.revises)
      if (!parent) {
        // Fail CLOSED like onServe — linking the project to the doomed working-copy row
        // would split the kitchen and resurrect the duplicate-draft bug at Serve changes.
        setFlash("Couldn't reach that game's live version — try again in a moment.")
        return
      }
      identity = parent
    } else {
      const rev = await fetchOpenRevisionFor(g.id, uid)
      if (rev?.code) {
        freshCode = rev.code
        sourceAt = rev.updated_at
      }
    }
    const existing = await findProjectByGame(uid, identity.id)
    if (existing) {
      // Adopt outside edits ONLY when the game side is genuinely NEWER than the kitchen —
      // plain code inequality can't tell direction, and the door must never regress newer
      // unserved kitchen work to older served code (adversarial-review fix). Both
      // timestamps are server-stamped, so they're comparable.
      const gameIsNewer = new Date(sourceAt).getTime() > new Date(existing.updated_at).getTime()
      const changedOutside = gameIsNewer && existing.code !== freshCode
      const adoptAt = Date.now()
      const adopted: StudioProjectRow = changedOutside
        ? {
            ...existing,
            code: freshCode,
            messages: [
              ...(Array.isArray(existing.messages) ? existing.messages : []),
              {
                role: 'studio',
                text: "Picked up your game's latest code — it was edited outside the kitchen.",
                at: adoptAt,
                prompt: 'Picked up edits made outside the kitchen',
                kind: 'import',
              },
            ],
          }
        : existing
      if (changedOutside) {
        void saveProject(adopted.id, { code: adopted.code, messages: adopted.messages })
        // The pickup is part of the game's story — a restorable row in the version rail
        // (durable via vid + a local snapshot, so the pre-first-cook state is reachable).
        pushSnapshot(adopted.id, adoptAt, freshCode)
        void addVersion(uid, adopted.id, {
          code: freshCode,
          prompt: 'Picked up edits made outside the kitchen',
          kind: 'import',
          summary: null,
          model: null,
        }).then((meta) => {
          if (!meta || projectIdRef.current !== adopted.id) return
          setMessages((prev) =>
            prev.map((m) => (m.role === 'studio' && m.at === adoptAt ? { ...m, vid: meta.id } : m)),
          )
        })
      }
      setProjects((prev) => [adopted, ...prev.filter((x) => x.id !== adopted.id)])
      loadProject(adopted)
      setFlash("Back in this game's kitchen — same project, same history.")
    } else {
      try {
        const importAt = Date.now()
        const created = await createProject(uid, {
          title: identity.title || 'Untitled slop',
          code: freshCode,
          orientationTarget: 'either',
          model,
          messages: [
            {
              role: 'studio',
              text: "Imported this game's code — same game, and its kitchen history starts here.",
              at: importAt,
              prompt: 'Imported from your game page',
              kind: 'import',
            },
          ],
        })
        await linkProjectGame(created.id, identity.id).catch(() => {})
        pushSnapshot(created.id, importAt, freshCode)
        void addVersion(uid, created.id, {
          code: freshCode,
          prompt: 'Imported from your game page',
          kind: 'import',
          summary: null,
          model: null,
        }).then((meta) => {
          if (!meta || projectIdRef.current !== created.id) return
          setMessages((prev) =>
            prev.map((m) => (m.role === 'studio' && m.at === importAt ? { ...m, vid: meta.id } : m)),
          )
        })
        const linked = { ...created, game_id: identity.id }
        setProjects((prev) => [linked, ...prev.filter((x) => x.id !== linked.id)])
        loadProject(linked)
        setFlash("Opened a kitchen project for this game — it'll keep its history from here.")
      } catch {
        setFlash("Couldn't open that game in Studio.")
        return
      }
    }
    // Merge (don't replace) this game's live state so the badge + serve button are right.
    void fetchProjectGameStates([identity.id]).then((m) =>
      setProjectGames((prev) => ({ ...prev, ...m })),
    )
  }

  // REMIX (the explicit fork): a brand-new, UNLINKED kitchen project seeded from the game's
  // code. Its serve path creates a fresh game; the original is never touched. This is the
  // deliberate sibling of the door — Edit keeps identity (owner-only), Remix diverges and
  // is for EVERYONE: if you can play a game, you can remix it (the same link-access rule
  // as playing — fetched via get_game_by_slug, so removed games stay owner-only).
  // DECIDED: Remix takes the slug's code VERBATIM (what players see at that URL) — unlike
  // Edit, which adopts an open working copy's staged code, because Edit continues the
  // work-in-progress while Remix forks the game as it stands.
  const openGameRemix = async (slug: string, uid: string) => {
    const g = await fetchPlayableGameBySlug(slug)
    if (!g) {
      setFlash("Couldn't find that game to remix.")
      return
    }
    if (g.source_type !== 'code' || !g.code) {
      setFlash('Only code games can be remixed in Studio — this one embeds a link.')
      return
    }
    try {
      const srcTitle = g.title || 'Untitled slop'
      const remixAt = Date.now()
      const created = await createProject(uid, {
        title: `${srcTitle.slice(0, 72)} remix`,
        code: g.code,
        orientationTarget: 'either',
        model,
        messages: [
          {
            role: 'studio',
            text: `Remixed from “${srcTitle}” — this kitchen is yours to cook in; the original stays untouched.`,
            at: remixAt,
            prompt: `Remixed from “${srcTitle}”`,
            kind: 'import',
          },
        ],
      })
      pushSnapshot(created.id, remixAt, g.code)
      void addVersion(uid, created.id, {
        code: g.code,
        prompt: `Remixed from “${srcTitle}”`,
        kind: 'import',
        summary: null,
        model: null,
      }).then((meta) => {
        if (!meta || projectIdRef.current !== created.id) return
        setMessages((prev) =>
          prev.map((m) => (m.role === 'studio' && m.at === remixAt ? { ...m, vid: meta.id } : m)),
        )
      })
      setProjects((prev) => [created, ...prev.filter((x) => x.id !== created.id)])
      loadProject(created)
      setFlash('Remixed into a fresh kitchen project — the original is untouched.')
    } catch {
      setFlash("Couldn't remix that game.")
    }
  }

  useEffect(() => {
    if (authLoading || gameEntryRef.current) return
    // Two doors share the machinery: ?game= (edit — reopen the game's own project) and
    // ?remix= (fork — a brand-new project). The stash encodes the mode as 'remix:<slug>'.
    let target: string | null = searchParams.get('game')
    let mode: 'edit' | 'remix' = 'edit'
    const remixParam = searchParams.get('remix')
    if (!target && remixParam) {
      target = remixParam
      mode = 'remix'
    }
    if (!target && user) {
      // A door interrupted by login resumes from the stash (the OAuth/magic-link reload
      // strips the query param — the stash is what survives to finish the trip).
      try {
        const s = sessionStorage.getItem('gameslop.studio.door')
        if (s) {
          if (s.startsWith('remix:')) {
            target = s.slice(6)
            mode = 'remix'
          } else {
            target = s
          }
        }
      } catch {
        /* ignore */
      }
    }
    if (!target) return
    if (!user) {
      if (doorNudgedRef.current) return
      doorNudgedRef.current = true
      try {
        sessionStorage.setItem('gameslop.studio.door', mode === 'remix' ? `remix:${target}` : target)
      } catch {
        /* ignore */
      }
      navigate('/studio', { replace: true })
      setFlash(
        mode === 'remix'
          ? 'Log in to remix this game into your own kitchen.'
          : 'Log in to open your game in Studio.',
      )
      onNeedLogin()
      return
    }
    gameEntryRef.current = true
    try {
      sessionStorage.removeItem('gameslop.studio.door')
    } catch {
      /* ignore */
    }
    // Consume the param so refresh / back-nav doesn't re-run the door.
    const run = mode === 'remix' ? openGameRemix(target, user.id) : openGameInStudio(target, user.id)
    void run.finally(() => navigate('/studio', { replace: true }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, user, authLoading])

  // Blank the editor to a fresh, unsaved slate (no flush — used by New project after its own
  // flush, and by delete when the removed project was the one currently open).
  const resetEditor = () => {
    // A stream may be mid-flight (New project / delete-open-project are never disabled) —
    // kill it AND advance the epoch so a completion that already left the server can't
    // dump the old build into the blanked slate (projectId may be null→null here, which
    // the id-comparison guard alone can't see).
    abortRef.current?.abort()
    runEpochRef.current++
    freshLocalRef.current = false
    ensureRef.current = false
    clearPendingPromote()
    setProjectId(null)
    setTitle('')
    setCurrentHtml('')
    setMessages([])
    setPrompt('')
    setLogs([])
    // Round-23 fix: without this, a loaded project's orientation target silently leaked
    // into the NEXT new game's create prompt (the picker UI is gone; 'either' = model infers).
    setOrientation('either')
    setSynced('saved')
    clearSnapshots(null)
    notesKeyRef.current = 'gameslop.studio.notes.local'
    setNotes('')
    try {
      localStorage.removeItem('gameslop.studio.draft')
      localStorage.removeItem('gameslop.studio.notes.local')
    } catch {
      /* ignore */
    }
  }

  const newProject = () => {
    flushCurrent()
    resetEditor()
    setView('workspace')
    setSearchOpen(false)
    setMenuId(null)
  }

  // Open the full-page games hub, refreshing the list + each project's served/draft state first
  // (so a game served on the /preview page shows up as "Served" the moment you come back).
  const openHub = () => {
    setView('hub')
    setRenamingId(null)
    setPendingDelete(null)
    setMenuId(null)
    if (user) {
      void listProjects(user.id).then((list) => {
        // Merge (same reasoning as the sign-in load): never drop a row another path added.
        setProjects((prev) => {
          const prevById = new Map(prev.map((p) => [p.id, p]))
          const listIds = new Set(list.map((p) => p.id))
          const merged = list.map((p) => {
            const mine = prevById.get(p.id)
            return mine?.game_id && !p.game_id ? { ...p, game_id: mine.game_id } : p
          })
          return [...prev.filter((p) => !listIds.has(p.id)), ...merged]
        })
        void refreshProjectStates(list)
      })
    }
  }

  // Duplicate a saved game into a fresh, independent project — a "fork" to experiment on without
  // risking the current one. This is the game-native answer to "a new chat inside a project": you
  // branch the artifact (and its version history starts clean), you don't fork the conversation.
  const duplicateProject = async (p: StudioProjectRow) => {
    setMenuId(null)
    if (!user) return
    try {
      const copy = await createProject(user.id, {
        title: `${(p.title || 'Untitled slop').slice(0, 72)} remix`,
        code: p.code,
        orientationTarget: p.orientation_target,
        model: p.model,
        // Strip vids — those durable rows belong to the SOURCE project (deleting/pruning it
        // would strand them); the copy's version history starts clean, per the comment above.
        messages: Array.isArray(p.messages) ? p.messages.map(({ vid: _vid, ...rest }) => rest) : [],
      })
      setProjects((prev) => [copy, ...prev.filter((x) => x.id !== copy.id)])
      setFlash('Remixed — a fresh project to experiment on. The original is untouched.')
    } catch {
      setFlash("Couldn't remix that project.")
    }
  }

  const renameProject = (id: string, name: string) => {
    const nextTitle = name.trim() || 'Untitled slop'
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, title: nextTitle } : p)))
    if (id === projectId) setTitle(nextTitle)
    void saveProject(id, { title: nextTitle })
    setRenamingId(null)
  }

  const removeProject = (id: string) => {
    void deleteProject(id)
    clearSnapshots(id)
    setProjects((prev) => prev.filter((p) => p.id !== id))
    setPendingDelete(null)
    if (id === projectId) resetEditor()
  }

  // Re-mount the preview iframe whenever the game changes (full reload).
  useEffect(() => {
    if (currentHtml) setPreviewKey((k) => k + 1)
  }, [currentHtml])

  // Capture runtime/console errors posted by the errorBeacon shim in the sandbox.
  // Capture runtime/console errors from the preview. Only GamePlayer's REAL frame gets the
  // errorBeacon (the detection probes don't), so any __gameslop_console is from our game.
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const c = (e.data as { __gameslop_console?: { level: string; message: string } } | null)
        ?.__gameslop_console
      if (!c) return
      const level = (['error', 'warn', 'info', 'log'].includes(c.level) ? c.level : 'log') as LogLevel
      setLogs((prev) => [...prev.slice(-149), { level, message: c.message, at: Date.now() }])
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2600)
    return () => clearTimeout(t)
  }, [flash])

  // POST-BUILD HEALTH CHECK: if the freshly built game throws while it loads, say so IN THE
  // CHAT with a one-click fix — casual creators never open the console, and "it built but
  // it's broken" is the moment they walk away. Consented spend: this only OFFERS the fix.
  // Armed by run()'s success path; the 8s window scopes it to load-time errors, not deep
  // mid-play ones (those still show in the console + ⚡ Fix last error).
  const healthRef = useRef<{ at: number; offered: boolean }>({ at: 0, offered: true })
  useEffect(() => {
    const h = healthRef.current
    if (h.offered || busy || Date.now() - h.at > 8000) return
    const errs = logs.filter((l) => l.level === 'error')
    if (errs.length === 0) return
    h.offered = true
    const ctx = errs
      .slice(0, 3)
      .map((e) => e.message)
      .join('\n')
    setMessages((prev) => [
      ...prev,
      {
        role: 'studio',
        text: `Heads up — the game hit ${errs.length === 1 ? 'an error' : `${errs.length} errors`} as it loaded. Want me to fix ${errs.length === 1 ? 'it' : 'them'}?`,
        at: Date.now(),
        fixCtx: ctx,
      },
    ])
  }, [logs, busy])

  // Open THE MENU sized to the room actually above the composer (its anchor), so it can
  // never poke off the top of a short viewport — it scrolls instead.
  const openMenu = useCallback((tab: 'models' | 'keys' = 'models') => {
    const top = composeRef.current?.getBoundingClientRect().top
    setMenuMaxH(top && top > 180 ? Math.min(600, Math.round(top) - 24) : 320)
    setMenuTab(tab)
    setMenuOpen(true)
  }, [])

  // THE MENU closes on any pointer-down outside the composer box.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (composeRef.current && !composeRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [menuOpen])

  // Esc closes the image lightbox.
  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLightbox(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  // ⌘K / Ctrl-K opens the search palette from anywhere; Esc closes whatever floats —
  // the palette, card menus, THE MENU, and (round-23 fix) the settings + code modals too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setQuery('')
        setSearchOpen(true)
      } else if (e.key === 'Escape') {
        setSearchOpen(false)
        setMenuId(null)
        setMenuOpen(false)
        setCodeOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The browser tab names the project while you're in the kitchen (restored on leave).
  const prevDocTitleRef = useRef(document.title)
  useEffect(() => {
    document.title = `${title.trim() || 'Untitled slop'} · GameSlop Studio`
  }, [title])
  useEffect(() => {
    const prev = prevDocTitleRef.current
    return () => {
      document.title = prev
    }
  }, [])

  // Notes scratchpad: load the local working copy's notes on mount (loadProject swaps to a
  // project's notes); persist (debounced) to whatever key is current. localStorage-backed, per
  // project, so no migration — the current game's notes follow it.
  useEffect(() => {
    try {
      setNotes(localStorage.getItem(notesKeyRef.current) ?? '')
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(notesKeyRef.current, notes)
      } catch {
        /* ignore */
      }
    }, 500)
    return () => clearTimeout(t)
  }, [notes])

  // Pick a model off THE MENU. Ready → make it the active selection + pin it. Locked → hop to
  // the Keys tab to connect its provider, remembering the pick so it auto-selects on verify.
  // The active KEY is derived from storage (apiKey memo), so switching provider here can never
  // leave a stale key behind — the whole class of drawer-transaction bugs is gone.
  const chooseMenuEntry = (e: MenuEntry, close = true) => {
    const res = resolveMenuEntry(e)
    if (!res) {
      pendingEntryRef.current = e
      setMenuTab('keys')
      setKeyStatus({ kind: 'idle' })
      return
    }
    setProviderId(res.providerId)
    setModel(res.model)
    setBaseUrl(res.providerId === 'custom' ? baseUrl : '')
    modelPinnedRef.current = true
    setPrefs({
      providerId: res.providerId,
      model: res.model,
      baseUrl: getPrefs()?.baseUrl ?? '',
      modelPinned: true,
    })
    if (close) setMenuOpen(false)
  }

  // A key just verified for `pid`: finish the funnel (the locked model they tapped) or, if
  // they aren't on a working model yet, hop onto the best one this key just unlocked.
  const onKeyConnected = (pid: string) => {
    const pend = pendingEntryRef.current
    if (pend && resolveMenuEntry(pend)) {
      pendingEntryRef.current = null
      chooseMenuEntry(pend, true)
      return
    }
    const active = menuEntryFor(providerId, model)
    if (!active || !resolveMenuEntry(active)) {
      const best = MENU.find((m) => resolveMenuEntry(m))
      if (best) chooseMenuEntry(best, false)
      else if (pid !== providerId) {
        setProviderId(pid)
        modelPinnedRef.current = false
      }
    }
  }

  // Verify a pasted key, then STORE it (immediate, per-provider — no staging). forceProvider
  // is set when the prefix isn't recognizable and the user picked the provider by hand.
  const verifyKey = async (raw: string, forceProvider?: string) => {
    const key = raw.trim()
    if (key.length < 12) {
      setKeyStatus({ kind: 'idle' })
      return
    }
    const det = forceProvider ?? detectProviderId(key) ?? undefined
    if (!det) {
      setKeyStatus({ kind: 'ask' })
      return
    }
    const p = getProvider(det)
    setKeyStatus({ kind: 'checking', providerId: det, label: p.label })
    const seq = ++verifySeqRef.current
    try {
      const ids = await listModels(p, key, undefined)
      if (seq !== verifySeqRef.current) return
      if (ids.length === 0) {
        setKeyStatus({ kind: 'bad', providerId: det, label: p.label })
        return
      }
      storeKey(det, key)
      setKeyStatus({ kind: 'ok', providerId: det, count: ids.length, label: p.label })
      setKeyPaste('')
      onKeyConnected(det)
    } catch {
      if (seq === verifySeqRef.current) setKeyStatus({ kind: 'bad', providerId: det, label: p.label })
    }
  }

  // Debounced paste handler for the one key box.
  const onKeyPaste = (val: string) => {
    setKeyPaste(val)
    setKeyStatus(val.trim().length >= 12 ? { kind: 'checking' } : { kind: 'idle' })
    if (keyPasteTimer.current) window.clearTimeout(keyPasteTimer.current)
    keyPasteTimer.current = window.setTimeout(() => void verifyKey(val), 450)
  }

  // Remove a provider's key. If it was the active one, hop to any other ready model.
  const removeProviderKey = (pid: string) => {
    storeKey(pid, '')
    if (pid === 'custom') setCustomKey('')
    if (keyStatus.providerId === pid) setKeyStatus({ kind: 'idle' })
    if (pid === providerId) {
      const best = MENU.find((m) => resolveMenuEntry(m))
      if (best) chooseMenuEntry(best, false)
    }
  }

  // Connect a custom OpenAI-compatible endpoint (base URL + key + model id). Best-effort
  // verify (many endpoints don't expose /models), but connect either way.
  const connectCustom = async () => {
    const base = baseUrl.trim()
    const key = customKey.trim()
    const mdl = model.trim()
    if (!base || !key || !mdl) return
    setDetecting(true)
    setCustomError(null)
    let reachable = true
    try {
      const ids = await listModels(getProvider('custom'), key, base)
      reachable = ids.length > 0
    } catch {
      reachable = false
    }
    setDetecting(false)
    storeKey('custom', key)
    setProviderId('custom')
    modelPinnedRef.current = true
    setPrefs({ providerId: 'custom', model: mdl, baseUrl: base, modelPinned: true })
    if (reachable) {
      setMenuOpen(false)
      setFlash('Custom endpoint connected.')
    } else {
      // Couldn't confirm — keep the menu open with a soft note; it may still work at run time.
      setCustomError("Saved, but we couldn't list models from that endpoint — it may still work when you build.")
      setFlash('Custom endpoint saved.')
    }
  }

  // Focus the paste box whenever the Keys tab is on screen (open, or switched to).
  useEffect(() => {
    if (menuOpen && menuTab === 'keys') keyPasteInputRef.current?.focus()
  }, [menuOpen, menuTab])

  const run = useCallback(
    async (
      text: string,
      isEdit: boolean,
      extra?: { images?: ImageInput[]; thumbs?: string[]; sendText?: string; fullDoc?: boolean },
    ) => {
      const t = text.trim()
      if (!t || busy) return
      if (!apiKey.trim()) {
        pendingEntryRef.current = null
        // Make sure the menu's surface is actually on screen ('⚡ Fix last error' can fire
        // with the chat collapsed or the Notes tab up — an invisible popover would latch).
        setChatOpen(true)
        setChatTab('chat')
        openMenu('keys')
        setFlash('Connect a model first — paste an API key.')
        return
      }
      const images = extra?.images ?? []
      const sendText = (extra?.sendText ?? text).trim()
      setBusy(true)
      setLogs([])
      logStudio(
        `Generating with ${model || 'your model'}${images.length ? ` · ${images.length} image${images.length > 1 ? 's' : ''}` : ''}…`,
      )
      setStreamText('')
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: t, at: Date.now(), thumbs: extra?.thumbs?.length ? extra.thumbs : undefined },
      ])
      const controller = new AbortController()
      abortRef.current = controller
      // If the user switches projects mid-stream, the completion must be DROPPED — state
      // writes here would land in the newly opened project and autosave into its row
      // (review F3). The one legal transition: null → an id, when THIS work got promoted
      // to a project while streaming (freshLocalRef marks that case).
      const startedProject = projectIdRef.current
      const startedEpoch = runEpochRef.current
      const switchedProject = () =>
        runEpochRef.current !== startedEpoch ||
        (projectIdRef.current !== startedProject &&
          !(startedProject === null && freshLocalRef.current))
      let acc = ''
      // CONVERSATIONAL CONTINUITY: the chat log used to be for humans only — the model got
      // ONE user turn per request and no memory, so "undo that" or "like before" meant
      // nothing. Now the recent turns ride along (asks + result titles, never the code-heavy
      // payloads — the game itself travels once, inside the final edit prompt). Consecutive
      // same-role turns are merged and the list must start with 'user' (Anthropic rejects
      // non-alternating chats); failed-build noise is skipped.
      const finalPrompt =
        isEdit && currentHtml
          ? buildEditPrompt(currentHtml, sendText, extra?.fullDoc)
          : buildCreatePrompt(sendText, orientation)
      const history: { role: 'user' | 'assistant'; content: string }[] = []
      for (const m of messages.slice(-12)) {
        if (m.bad) continue
        if (m.role === 'user' && m.text.trim()) history.push({ role: 'user', content: m.text })
        else if (m.role === 'studio' && m.prompt) {
          history.push({ role: 'assistant', content: m.summary?.title || m.text })
        }
      }
      const turns: { role: 'user' | 'assistant'; content: string }[] = []
      for (const t of [...history.slice(-8), { role: 'user' as const, content: finalPrompt }]) {
        const last = turns[turns.length - 1]
        if (last && last.role === t.role) last.content = `${last.content}\n\n${t.content}`
        else turns.push({ ...t })
      }
      while (turns.length && turns[0].role !== 'user') turns.shift()
      // THE HONEST METER: rough token tally for this exchange (chars ÷ 4; images extra),
      // logged to the console strip — BYOK creators should see what each build costs them.
      const turnsChars = turns.reduce((n, turn) => n + turn.content.length, 0)
      let sentChars = STUDIO_SYSTEM_PROMPT.length + turnsChars
      let recvChars = 0
      try {
        let reply = await streamCompletion({
          provider,
          apiKey,
          model,
          baseUrl: provider.custom ? baseUrl : undefined,
          system: STUDIO_SYSTEM_PROMPT,
          messages: turns,
          images,
          signal: controller.signal,
          onDelta: (d) => {
            acc += d
            setStreamText(acc)
          },
        })
        recvChars += reply.length
        if (switchedProject()) return // dropped — the workspace belongs to another project now
        // TARGETED EDITS first: on a change request the model preferably replies with small
        // SEARCH/REPLACE patches (only the diff travels back — no output ceiling, no token
        // waste). Application is all-or-nothing: a patch that doesn't line up changes
        // NOTHING and the working version stays. A full document still means a rebuild.
        const patchRes =
          isEdit && currentHtml ? applyEditReply(currentHtml, reply) : ({ kind: 'none' } as const)
        let html = ''
        let patchCount = 0
        if (patchRes.kind === 'ok') {
          html = patchRes.html
          patchCount = patchRes.patchCount
        } else if (patchRes.kind === 'failed') {
          // Rare escape hatch: a legitimate full-document rebuild whose game content happens
          // to contain marker-looking lines gets hijacked into the patch parser and fails.
          // If the reply actually carries a complete document, prefer it over a dead-end.
          const doc = extractHtml(reply)
          if (doc && /^\s*(<!doctype|<html)/i.test(doc) && /<\/html>/i.test(doc)) {
            html = doc
          } else {
            // ONE automatic correction round — the same invisible self-repair the ChatGPT/
            // Claude edit layers run. The model sees which patch missed, its own failed
            // reply, and the file again; most misses are copy drift and land on the second
            // try. The user just sees a slightly longer build.
            logStudio(`A patch missed (${patchRes.reason}) — asking the model to correct it…`)
            acc = ''
            setStreamText('')
            try {
              const correctionAsk = `Your patches could not be applied: ${patchRes.reason}. Each SEARCH block must be an EXACT, character-for-character copy of a contiguous span of the current file. Here is the current game again:\n\n${currentHtml}\n\nRe-emit the complete corrected set of SEARCH/REPLACE patches (copy each SEARCH span exactly from the file above, including indentation), or return the complete updated document if that is easier.`
              sentChars += STUDIO_SYSTEM_PROMPT.length + turnsChars + reply.length + correctionAsk.length
              const retryReply = await streamCompletion({
                provider,
                apiKey,
                model,
                baseUrl: provider.custom ? baseUrl : undefined,
                system: STUDIO_SYSTEM_PROMPT,
                messages: [
                  ...turns,
                  { role: 'assistant', content: reply },
                  { role: 'user', content: correctionAsk },
                ],
                images,
                signal: controller.signal,
                onDelta: (d) => {
                  acc += d
                  setStreamText(acc)
                },
              })
              recvChars += retryReply.length
              if (switchedProject()) return
              const retryRes = applyEditReply(currentHtml, retryReply)
              if (retryRes.kind === 'ok') {
                html = retryRes.html
                patchCount = retryRes.patchCount
                reply = retryReply // the changelog card comes from the corrected reply
              } else {
                const rdoc = extractHtml(retryReply)
                if (rdoc && /^\s*(<!doctype|<html)/i.test(rdoc) && /<\/html>/i.test(rdoc)) {
                  html = rdoc
                  reply = retryReply
                }
              }
            } catch (err) {
              // Stop pressed → let the outer catch say "Stopped."; any other retry failure
              // (network, truncation) falls through to the honest no-change message.
              if (controller.signal.aborted) throw err
            }
            if (!html) {
              // Never leave a paying creator at a dead end: on a small file, offer the
              // explicit whole-file rebuild as a one-click action (big files can't — a
              // full rewrite would risk the output cap, which is worse than this miss).
              const canRebuild = currentHtml.length <= FULL_DOC_LIMIT
              setMessages((prev) => [
                ...prev,
                {
                  role: 'studio',
                  text: `That edit didn't apply cleanly, even after a correction pass — ${patchRes.reason}. Nothing was changed; your game is exactly as it was. ${canRebuild ? 'Try rephrasing, split the change into smaller pieces, or use the rebuild button below.' : 'Try rephrasing, or split the change into smaller pieces.'}`,
                  bad: true,
                  at: Date.now(),
                  rebuild: canRebuild ? t : undefined,
                },
              ])
              logStudio('Edit patches failed to apply — game unchanged')
            }
          }
        } else if (/^NOTE:/i.test(reply.trim())) {
          // The model deliberately made NO change (e.g. an undo request → use Restore, or
          // the ask is already true of the game). Show its note; nothing is saved or spent.
          setMessages((prev) => [
            ...prev,
            { role: 'studio', text: reply.trim().replace(/^NOTE:\s*/i, ''), at: Date.now() },
          ])
          logStudio('No code change needed')
        } else {
          html = extractHtml(reply)
          if (html && extractPatches(reply)) {
            // A patch-shaped reply with no game to patch (first build, or an empty editor).
            // Patches can't create a game — never save marker soup as the document.
            html = ''
            setMessages((prev) => [
              ...prev,
              {
                role: 'studio',
                text: 'The model sent an edit patch, but there was no game here to patch — ask again for a complete game.',
                bad: true,
                at: Date.now(),
              },
            ])
          } else if (!html) {
            setMessages((prev) => [
              ...prev,
              { role: 'studio', text: "That reply didn't contain a game — try again or rephrase.", bad: true, at: Date.now() },
            ])
          } else if (!/<\/html>/i.test(html)) {
            // The doc opened but never closed — truncated mid-file (the provider didn't send
            // a finish_reason, so the client's stop-reason check couldn't catch it). Reject it
            // so we never save a broken game over the working one. Keeps the previous version.
            setMessages((prev) => [
              ...prev,
              {
                role: 'studio',
                text: 'The game came back cut off — it got bigger than the model can rewrite in one response, so this build would be broken. Your previous version is untouched. Make one focused change at a time, or switch to a model with a larger output limit.',
                bad: true,
                at: Date.now(),
              },
            ])
            logStudio('Generation truncated — output too long to finish')
            html = ''
          }
        }
        if (html) {
          const at = Date.now()
          const summary = extractSummary(reply) ?? undefined
          setCurrentHtml(html)
          // The project may have been MINTED during the stream (the null→id promote is the
          // one legal switch) — re-read the live id so the snapshot lands under the right
          // key and the durable version isn't skipped (adversarial-review find).
          const pid = projectIdRef.current
          // Snapshot this version for rollback (same timestamp as the patch message so the
          // version-rail row can find + restore it).
          pushSnapshot(pid, at, html)
          // …and the DURABLE version (cross-device). Fire-and-forget: a failed insert
          // (e.g. migration not applied yet) never blocks the build — the rail just falls
          // back to the local snapshot. Guests record once their work is promoted. When the
          // insert lands, its row id is stamped onto the patch message (vid) so Restore
          // works from ANY device. (Known, accepted leak: switch projects while the insert
          // is in flight and the stamp is dropped — the row prunes away on its own.)
          if (user && pid) {
            void addVersion(user.id, pid, {
              code: html,
              prompt: t,
              kind: isEdit ? 'edit' : 'create',
              summary: summary ?? null,
              model: model || null,
            }).then((meta) => {
              if (!meta || projectIdRef.current !== pid) return
              setMessages((prev) =>
                prev.map((m) => (m.role === 'studio' && m.at === at ? { ...m, vid: meta.id } : m)),
              )
            })
          }
          // This session produced real work → promotable to a project / persist it. For a GUEST,
          // also flag it in localStorage so the promote survives the login page-reload.
          freshLocalRef.current = true
          if (!user) markPendingPromote()
          if (!title) setTitle(deriveTitle(t))
          setMessages((prev) => [
            ...prev,
            {
              role: 'studio',
              text: isEdit ? 'Updated your game.' : 'Cooked up your game — give it a play.',
              at,
              prompt: t,
              kind: isEdit ? 'edit' : 'create',
              summary,
            },
          ])
          logStudio(
            isEdit
              ? patchCount
                ? `Edit applied — ${patchCount} ${patchCount === 1 ? 'patch' : 'patches'}, preview reloaded`
                : 'Edit applied — preview reloaded'
              : 'Game built — preview ready',
          )
          // Arm the post-build health check: load-time errors in the next few seconds get
          // surfaced in the chat with a one-click fix.
          healthRef.current = { at: Date.now(), offered: false }
        }
        // The honest meter — every exchange, success or miss, shows what it roughly cost.
        logStudio(`≈${fmtTok(sentChars / 4)} tokens in · ${fmtTok(recvChars / 4)} out`)
      } catch (err) {
        if (switchedProject()) return // dropped quietly — never write into the new project's chat
        if (controller.signal.aborted) {
          setMessages((prev) => [...prev, { role: 'studio', text: 'Stopped.', bad: true, at: Date.now() }])
          logStudio('Stopped')
        } else {
          const base = err instanceof Error ? err.message : 'Generation failed.'
          const hint =
            images.length > 0
              ? " — if this model can't read images, switch to a vision-capable one in settings."
              : ''
          setMessages((prev) => [...prev, { role: 'studio', text: base + hint, bad: true, at: Date.now() }])
          logStudio('Generation failed')
        }
      } finally {
        setBusy(false)
        setStreamText('')
        abortRef.current = null
      }
    },
    [busy, apiKey, provider, model, baseUrl, currentHtml, messages, orientation, title, user, projectId, logStudio, openMenu],
  )

  const onSend = () => {
    // Ctrl+Enter can reach here while a build streams (only the button becomes Stop) —
    // run() would bail silently AFTER the composer was wiped, destroying the typed prompt.
    if (busy) return
    const typed = prompt.trim()
    const ready = attachments.filter((a) => a.status === 'ready')
    const imgs = ready.filter((a) => a.kind === 'image')
    const txts = ready.filter((a) => a.kind === 'text')
    if (attachments.some((a) => a.status === 'loading')) {
      setFlash('Hang on — an attachment is still loading.')
      return
    }
    // Nothing to send at all.
    if (!typed && !imgs.length && !txts.length) return
    // No model connected yet → open THE MENU and KEEP the typed idea (round-23 fix: the
    // old flow cleared the composer before bailing, destroying a first-timer's prompt at
    // the exact moment they'd invested the most).
    if (!apiKey.trim()) {
      openMenu()
      setFlash('Pick who cooks first — your idea stays right in the composer.')
      return
    }

    const displayText = typed || (imgs.length ? '(see attached image)' : '')
    let sendText = typed || (imgs.length ? 'Use the attached image(s) as the reference for this game.' : '')
    if (txts.length) {
      const files = txts
        .map((a) => `Attached file "${a.name}":\n\`\`\`\n${a.text ?? ''}\n\`\`\``)
        .join('\n\n')
      sendText = sendText ? `${sendText}\n\n${files}` : files
    }
    const images: ImageInput[] = imgs.map((a) => ({ mime: a.mime as string, data: a.sendData as string }))
    const thumbs = imgs.map((a) => a.thumbUrl as string).filter(Boolean)

    setPrompt('')
    setAttachments([])
    // The chat-message text must never be the file-dump sendText (up to 20k chars per file —
    // it would render as a wall AND ride along in the conversational history of the next
    // dozen requests). The model still gets the full dump via extra.sendText.
    void run(displayText || '(see attached files)', !!currentHtml, { images, thumbs, sendText })
  }

  const stop = () => abortRef.current?.abort()

  // ⚡ Fix last error — now with the surrounding console context, so one fix round has
  // enough to actually land instead of chasing a bare one-line message.
  const fixError = (message: string) => {
    const recent = logs
      .filter((l) => l.level === 'error' || l.level === 'warn')
      .slice(-4)
      .map((l) => `${l.level}: ${l.message}`)
      .join('\n')
    void run(
      `Fix this runtime error: ${message}${recent ? `\n\nRecent console output:\n${recent}` : ''}`,
      true,
    )
  }

  const onServe = async () => {
    if (!currentHtml) {
      setFlash('Make a game first.')
      return
    }
    if (!user) {
      onNeedLogin()
      return
    }
    setServing(true)
    // Serving navigates to /preview, which unmounts Studio — flush the pending project
    // autosave first so the last chat turn / vid stamp can't be dropped on the way out.
    flushCurrent()
    try {
      // STATE-AWARE EXIT (the round-trip): never duplicate a linked game.
      //  · linked DRAFT → update the same row in place (slug + phone-QR continuity)
      //  · linked SERVED/UNLISTED → stage the code into the game's working copy; the
      //    /preview "Serve changes" flow publishes it (Studio never publishes directly)
      //  · no link, or the game is gone/removed → create a fresh draft (below)
      // Studio owns CODE only — title/description/genres/cover curated on /preview are
      // never clobbered by an update.
      const gid = projectId ? (projects.find((p) => p.id === projectId)?.game_id ?? null) : null
      if (gid) {
        const st = (await fetchProjectGameStates([gid]))[gid]
        if (st?.status === 'draft') {
          await updateGame(gid, { code: currentHtml })
          invalidatePageSnapshot('game', st.slug) // the cached /g page would play old code
          navigate(`/preview/${st.slug}`)
          return
        }
        if (st && (st.status === 'published' || st.status === 'unpublished')) {
          const parent = await fetchOwnGameById(gid)
          if (!parent) throw new Error("Couldn't reach your game — try again in a moment.")
          const rev = await getOrCreateRevision(parent, user.id)
          await updateGame(rev.id, { code: currentHtml })
          invalidatePageSnapshot('game', rev.slug)
          navigate(`/preview/${rev.slug}`)
          return
        }
        // A linked game we couldn't verify: 'removed' falls through to a fresh draft on
        // purpose, but a FAILED status check must not — creating here would duplicate the
        // draft (the exact bug the round-trip exists to fix). Fail closed.
        if (!st)
          throw new Error(
            "Couldn't check your game's status — it may have been deleted elsewhere. Try again, or refresh Studio.",
          )
      }
      // The games table requires a non-empty description (1–500 chars). Seed it from the
      // original idea prompt — a real, useful description the creator can refine on /preview.
      const idea = messages.find((m) => m.role === 'user')?.text?.trim()
      const description = (idea || title || 'A game made in GameSlop Studio.').slice(0, 500)
      const game = await submitGame(user.id, {
        title: (title || 'Untitled slop').slice(0, 80),
        description,
        sourceType: 'code',
        code: currentHtml,
      })
      if (projectId) await linkProjectGame(projectId, game.id).catch(() => {})
      navigate(`/preview/${game.slug}`)
    } catch (err) {
      // Surface the REAL reason — a Supabase error is a plain object, not an Error instance,
      // so the old `instanceof Error` check hid it behind a generic message.
      const msg =
        err instanceof Error
          ? err.message
          : (err as { message?: string; details?: string } | null)?.message ||
            (err as { details?: string } | null)?.details ||
            'Could not create a draft.'
      console.error('studio serve', err)
      setFlash(msg)
      setServing(false)
    }
  }

  const hasGame = !!currentHtml
  // Patch-aware streaming status: count completed REPLACE markers while an edit streams so
  // the busy bubble reads "Writing patch 3…" instead of a mystery. Gated on an early SEARCH
  // marker so full-document streams never pay for the scan.
  const livePatch =
    busy && /^<{5,9}\s*SEARCH/m.test(streamText.slice(0, 4000))
      ? (streamText.match(/^>{5,9}\s*REPLACE\s*$/gm)?.length ?? 0) + 1
      : 0
  const currentProject = projectId ? projects.find((p) => p.id === projectId) ?? null : null
  // The lifecycle badge shown in the bar: a saved project's derived state, else "In progress"
  // once there's a game this session, else nothing (a signed-out or empty editor).
  const stateBadge: ProjState | null = user
    ? currentProject
      ? projStateOf(currentProject, projectGames)
      : hasGame
        ? { key: 'progress', label: 'In progress' }
        : null
    : null
  // What the serve button will actually do, from the linked game's (cached) live status —
  // onServe re-fetches fresh before acting, so the label is a promise the action keeps.
  const linkedGame = currentProject?.game_id ? projectGames[currentProject.game_id] : undefined
  const serveKind: 'create' | 'draft' | 'live' = !linkedGame
    ? 'create'
    : linkedGame.status === 'draft'
      ? 'draft'
      : linkedGame.status === 'published' || linkedGame.status === 'unpublished'
        ? 'live'
        : 'create'
  const problems = logs.filter((l) => l.level === 'error' || l.level === 'warn')
  const errorCount = logs.reduce((n, l) => (l.level === 'error' ? n + 1 : n), 0)
  const lastError = [...logs].reverse().find((l) => l.level === 'error') ?? null
  const consoleView = consoleTab === 'problems' ? problems : logs
  // THE MENU derivations: which catalog entry the current selection is (null = off-menu),
  // whether any key exists at all (drives the chip's "Connect a model" state), and how many
  // providers are connected (the Keys-tab count on the chip). keyVersion re-reads storage.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const activeEntry = useMemo(() => menuEntryFor(providerId, model), [providerId, model, keyVersion])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const keyCount = useMemo(() => PROVIDERS.filter((p) => getKey(p.id).trim()).length, [keyVersion])
  const anyKey = keyCount > 0

  // The games-hub grid (filtered + sorted) and the ⌘K palette results, derived from the saved
  // project list. 'updated' keeps listProjects' newest-first order.
  const hubList = useMemo(() => {
    const q = hubQuery.trim().toLowerCase()
    const list = (q ? projects.filter((p) => (p.title || '').toLowerCase().includes(q)) : projects).slice()
    if (hubSort === 'name') list.sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    else if (hubSort === 'state')
      list.sort(
        (a, b) => STATE_RANK[projStateOf(a, projectGames).key] - STATE_RANK[projStateOf(b, projectGames).key],
      )
    return list
  }, [projects, projectGames, hubQuery, hubSort])
  const searchList = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (q ? projects.filter((p) => (p.title || '').toLowerCase().includes(q)) : projects).slice(0, 14)
  }, [projects, query])

  return (
    <div className="studio">
      <style>{STUDIO_CSS}</style>

      {/* LEFT RAIL — the collapsible app sidebar. Icons stay legible collapsed; expands to
          labels + your recent games. Replaces the old top bar as Studio's primary chrome. */}
      <nav className={`st-rail${railOpen ? ' is-open' : ''}`} aria-label="Studio">
        <div className="st-rail-head">
          {railOpen && (
            <Link to="/" className="st-rail-brand" title="Back to GameSlop" onClick={flushCurrent}>
              <Slopling pose="idle" size={30} className="st-rail-slopling" />
              <Wordmark className="st-rail-wm" />
              <span className="st-brandtag">Studio</span>
            </Link>
          )}
          <button
            type="button"
            className="st-railtoggle"
            onClick={() => setRailOpen((o) => !o)}
            title={railOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-pressed={railOpen}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M9 3v18" />
            </svg>
          </button>
        </div>

        <button type="button" className="st-navbtn" onClick={newProject} title="Start a new game">
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="st-navlabel">New game</span>
        </button>

        <button
          type="button"
          className={`st-navbtn${view === 'hub' ? ' is-on' : ''}`}
          onClick={openHub}
          title="Your games"
        >
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
          </span>
          <span className="st-navlabel">Games</span>
          {user && projects.length > 0 && <span className="st-navcount">{projects.length}</span>}
        </button>

        <button
          type="button"
          className="st-navbtn"
          onClick={() => {
            setQuery('')
            setSearchOpen(true)
          }}
          title={`Search your games (${KBD_SEARCH})`}
        >
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.3-4.3" />
            </svg>
          </span>
          <span className="st-navlabel">Search</span>
          <span className="st-navkbd">{KBD_SEARCH}</span>
        </button>

        <div className="st-rail-div" />

        <button
          type="button"
          className={`st-navbtn${view === 'workspace' && chatOpen ? ' is-on' : ''}`}
          onClick={() => (view === 'workspace' ? setChatOpen((o) => !o) : setView('workspace'))}
          title="Chat"
        >
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
          </span>
          <span className="st-navlabel">Chat</span>
        </button>

        <button
          type="button"
          className="st-navbtn"
          onClick={() => {
            setView('workspace')
            setCodeOpen(true)
          }}
          disabled={!hasGame}
          title="View the game's code"
        >
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 18l6-6-6-6M8 6l-6 6 6 6" />
            </svg>
          </span>
          <span className="st-navlabel">Code</span>
        </button>

        <button type="button" className="st-navbtn is-soon" disabled title="Assets — a per-game reference shelf, coming soon">
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <path d="M3.3 7L12 12l8.7-5M12 22V12" />
            </svg>
          </span>
          <span className="st-navlabel">Assets</span>
          <span className="st-navsoon">Soon</span>
        </button>

        {railOpen && user && projects.length > 0 && (
          <>
            <div className="st-rail-sec">In the kitchen</div>
            <div className="st-rail-recents">
              {projects.slice(0, 8).map((p) => {
                const st = projStateOf(p, projectGames)
                const g = p.game_id ? projectGames[p.game_id] : undefined
                const cover = g?.cover_url ?? null
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`st-recent${p.id === projectId && view === 'workspace' ? ' is-current' : ''}`}
                    onClick={() => loadProject(p)}
                    title={p.title || 'Untitled slop'}
                  >
                    <span className={`st-recent-cov${cover ? '' : ' is-empty'}`}>
                      {cover && <img src={cover} alt="" loading="lazy" />}
                    </span>
                    <span className="st-recent-title">{p.title || 'Untitled slop'}</span>
                    <span className={`st-recent-dot st-dotstate--${st.key}`} title={st.label} />
                  </button>
                )
              })}
            </div>
          </>
        )}

        <span className="st-spacer" />

        <Link to="/" className="st-navbtn" title="Back to GameSlop" onClick={flushCurrent}>
          <span className="st-navico">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </span>
          <span className="st-navlabel">GameSlop</span>
        </Link>

        {user ? (
          <div className="st-railuser" title={profile?.display_name || profile?.username || 'You'}>
            <span className="st-railuser-av">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt="" />
              ) : (
                (profile?.display_name || profile?.username || 'You')[0].toUpperCase()
              )}
            </span>
            <span className="st-railuser-name">{profile?.display_name || profile?.username || 'You'}</span>
          </div>
        ) : (
          <button type="button" className="st-navbtn" onClick={onNeedLogin} title="Log in">
            <span className="st-navico">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
              </svg>
            </span>
            <span className="st-navlabel">Log in</span>
          </button>
        )}
      </nav>

      <div className="st-main">
        {view === 'hub' ? (
          <div className="st-hub" onClick={() => setMenuId(null)}>
            <div className="st-hub-inner">
              <div className="st-hub-head">
                <h1 className="st-hub-title">Your games</h1>
                <span className="st-spacer" />
                {user && projects.length > 0 && (
                  <label className="st-hub-sort">
                    Sort
                    <select
                      value={hubSort}
                      onChange={(e) => setHubSort(e.target.value as 'updated' | 'name' | 'state')}
                    >
                      <option value="updated">Last updated</option>
                      <option value="name">Name</option>
                      <option value="state">State</option>
                    </select>
                  </label>
                )}
                <button className="st-serve st-serve--sm" onClick={newProject}>
                  + New game
                </button>
              </div>

              {!user ? (
                <div className="st-hub-empty">
                  <p>Log in to save your games and pick them back up on any device.</p>
                  <button className="st-serve st-serve--sm" onClick={onNeedLogin}>
                    Log in
                  </button>
                </div>
              ) : (
                <>
                  {projects.length > 0 && (
                    <div className="st-hub-searchbar">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="7" />
                        <path d="M21 21l-4.3-4.3" />
                      </svg>
                      <input
                        value={hubQuery}
                        onChange={(e) => setHubQuery(e.target.value)}
                        placeholder="Search your games…"
                        aria-label="Search your games"
                      />
                    </div>
                  )}

                  {hubList.length === 0 ? (
                    <div className="st-hub-empty">
                      {hubQuery ? (
                        <p>No games match “{hubQuery}”.</p>
                      ) : (
                        <>
                          <p>You haven't cooked up a game yet.</p>
                          <button className="st-serve st-serve--sm" onClick={newProject}>
                            Make your first game →
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="st-hub-grid">
                      {hubList.map((p) => {
                        const st = projStateOf(p, projectGames)
                        const g = p.game_id ? projectGames[p.game_id] : undefined
                        const cover = g?.cover_url ?? null
                        return (
                          <div key={p.id} className={`st-card${p.id === projectId ? ' is-current' : ''}`}>
                            <button
                              type="button"
                              className={`st-card-cover${cover ? '' : ' st-card-cover--empty'}`}
                              onClick={() => loadProject(p)}
                              title="Continue cooking"
                            >
                              {cover ? <img src={cover} alt="" loading="lazy" /> : <span className="st-card-orb" />}
                              <span className={`st-badge st-badge--${st.key} st-card-badge`}>{st.label}</span>
                            </button>
                            <div className="st-card-body">
                              <div className="st-card-row">
                                {renamingId === p.id ? (
                                  <input
                                    className="st-card-rename"
                                    value={renameText}
                                    autoFocus
                                    onChange={(e) => setRenameText(e.target.value)}
                                    onBlur={() => renameProject(p.id, renameText)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') renameProject(p.id, renameText)
                                      if (e.key === 'Escape') setRenamingId(null)
                                    }}
                                    maxLength={80}
                                  />
                                ) : (
                                  <button type="button" className="st-card-title" onClick={() => loadProject(p)}>
                                    {p.title || 'Untitled slop'}
                                  </button>
                                )}
                                <div className="st-card-menu-wrap" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    className="st-card-menu"
                                    onClick={() => setMenuId((id) => (id === p.id ? null : p.id))}
                                    aria-label="More actions"
                                  >
                                    ⋮
                                  </button>
                                  {menuId === p.id && (
                                    <div className="st-menu">
                                      <button type="button" onClick={() => loadProject(p)}>
                                        Continue cooking
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setMenuId(null)
                                          setRenamingId(p.id)
                                          setRenameText(p.title || '')
                                        }}
                                      >
                                        Rename
                                      </button>
                                      <button type="button" onClick={() => void duplicateProject(p)}>
                                        Remix
                                      </button>
                                      {g && st.key === 'draft' && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setMenuId(null)
                                            flushCurrent() // navigating unmounts Studio — don't drop a pending save
                                            navigate(`/preview/${g.slug}`)
                                          }}
                                        >
                                          Open draft ›
                                        </button>
                                      )}
                                      {g && (st.key === 'served' || st.key === 'unlisted') && (
                                        <a href={`/g/${g.slug}`} target="_blank" rel="noopener noreferrer">
                                          View live ↗
                                        </a>
                                      )}
                                      <div className="st-menu-div" />
                                      <button
                                        type="button"
                                        className="st-menu-del"
                                        onClick={() => {
                                          setMenuId(null)
                                          setPendingDelete(p.id)
                                        }}
                                      >
                                        Delete
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                              <span className="st-card-meta">Edited {timeAgo(new Date(p.updated_at).getTime())}</span>
                              {pendingDelete === p.id && (
                                <div className="st-card-actions">
                                  <span className="st-card-confirm">
                                    Delete this project? The game stays; its version history goes.
                                  </span>
                                  <span className="st-spacer" />
                                  <button className="st-card-danger" onClick={() => removeProject(p.id)}>
                                    Delete
                                  </button>
                                  <button className="st-card-link" onClick={() => setPendingDelete(null)}>
                                    Cancel
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="st-body">
              {/* LEFT — the prompt / chat */}
        {chatOpen && (
        <div className="st-chat" ref={chatRef} style={{ '--st-chat-w': `${chatWidth}px` } as React.CSSProperties}>
          {/* The project strip — what the old top bar carried, folded into the workspace:
              editable title + lifecycle badge + the honest save state. */}
          <div className="st-projstrip">
            <input
              className="st-ptitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Untitled slop"
              maxLength={80}
              aria-label="Project title"
            />
            {stateBadge && (
              <span className={`st-badge st-badge--${stateBadge.key} st-badge--sm`}>{stateBadge.label}</span>
            )}
            {/* Which plate this kitchen feeds — jump to the draft page / the live game.
                Flush first: navigating unmounts Studio, which would drop a pending autosave. */}
            {linkedGame && serveKind === 'draft' && (
              <button
                type="button"
                className="st-card-link"
                onClick={() => {
                  flushCurrent()
                  navigate(`/preview/${linkedGame.slug}`)
                }}
                title="This kitchen feeds your draft — open its draft page"
              >
                Open draft ›
              </button>
            )}
            {linkedGame && serveKind === 'live' && (
              <a
                className="st-card-link"
                href={`/g/${linkedGame.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                title="This kitchen feeds your live game — open its page"
              >
                View live ↗
              </a>
            )}
            {hasGame &&
              (user ? (
                projectId ? (
                  <span
                    className={`st-savestate st-savestate--${synced}`}
                    title={
                      synced === 'error'
                        ? "Your last change didn't sync — edit the game or chat again to retry"
                        : 'Synced to your account — pick it up on any device'
                    }
                  >
                    <span className="st-savedot" />{' '}
                    {synced === 'saving' ? 'Saving…' : synced === 'error' ? 'Save failed' : 'Saved'}
                  </span>
                ) : (
                  <span className="st-savestate" title="Saved in this browser">
                    <span className="st-savedot" /> On this device
                  </span>
                )
              ) : (
                <button
                  type="button"
                  className="st-savestate st-savestate--link"
                  onClick={onNeedLogin}
                  title="Saved in this browser — log in to keep it on any device"
                >
                  <span className="st-savedot" /> <strong>log in to keep it</strong>
                </button>
              ))}
          </div>
          <div className="st-chattabs">
            <button
              type="button"
              className={`st-chattab${chatTab === 'chat' ? ' is-on' : ''}`}
              onClick={() => setChatTab('chat')}
            >
              Chat
            </button>
            <button
              type="button"
              className={`st-chattab${chatTab === 'notes' ? ' is-on' : ''}`}
              onClick={() => setChatTab('notes')}
            >
              Notes
            </button>
          </div>

          {chatTab === 'notes' ? (
            <div className="st-notes-wrap">
              <textarea
                className="st-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Private notes for this game — ideas, TODOs, prompts to try later. Saved on this device."
              />
            </div>
          ) : (
            <>
          <div className="st-stream" aria-live="polite">
            {messages.length === 0 && !busy && (
              <div className="st-hello">
                <div className="st-hello-ai">
                  <span className="st-turn-av st-turn-av--ai">
                    <Slopling pose="idle" size={30} still />
                  </span>
                  <span className="st-turn-name">GameSlop AI</span>
                </div>
                <p className="st-hello-h">What should we make?</p>
                <p className="st-hello-p">
                  Describe your game in as much detail as you want — the mechanic, the goal, how it looks and
                  feels, the controls, the vibe. More detail lands a closer first build; a quick one-liner
                  works too, and we'll shape it from there.
                </p>
                {!anyKey && (
                  <button type="button" className="st-hello-connect" onClick={() => openMenu('keys')}>
                    <span className="st-hello-connect-h">First: connect a model</span>
                    <span className="st-hello-connect-p">
                      Studio is bring-your-own-AI — paste an API key from OpenAI, Anthropic, Google, and more.
                      You pay your provider directly: pennies per build on the cheap models, more like pocket
                      change on a flagship. GameSlop is free.
                    </span>
                  </button>
                )}
              </div>
            )}
            {messages.map((m, i) => {
              const ai = m.role === 'studio'
              const patchN = patchNoByIndex[i]
              return (
                <div key={i} className={`st-turn st-turn--${ai ? 'ai' : 'user'}${m.bad ? ' is-bad' : ''}`}>
                  <span className={`st-turn-av st-turn-av--${ai ? 'ai' : 'user'}`}>
                    {ai ? (
                      <Slopling pose="idle" size={30} still />
                    ) : profile?.avatar_url ? (
                      <img src={profile.avatar_url} alt="" />
                    ) : (
                      <span className="st-turn-av-fallback">
                        {(profile?.display_name || profile?.username || 'You')[0].toUpperCase()}
                      </span>
                    )}
                  </span>
                  <div className="st-turn-body">
                    <div className="st-turn-head">
                      <span className="st-turn-name">{ai ? 'GameSlop AI' : 'You'}</span>
                      {ai && model && <span className="st-ai-model">via {model}</span>}
                      {m.at && <span className="st-turn-time">{fmtTime(m.at)}</span>}
                    </div>
                    {ai ? (
                      <div className={`st-msg st-msg--studio${m.bad ? ' is-bad' : ''}`}>
                        {m.summary ? (
                          <>
                            <div className="st-sum-title">{m.summary.title}</div>
                            {m.summary.bullets.length > 0 && (
                              <ul className="st-sum-list">
                                {m.summary.bullets.map((b, j) => (
                                  <li key={j}>
                                    <span className="st-sum-check">✓</span>
                                    <span>{b}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        ) : (
                          m.text
                        )}
                        {patchN != null && <div className="st-patch-foot">Version #{patchN}</div>}
                        {m.fixCtx && (
                          <button
                            type="button"
                            className="st-msg-act"
                            onClick={() => void run(`Fix these runtime errors:\n${m.fixCtx}`, true)}
                            disabled={busy || !currentHtml}
                            title="Sends the errors (with console context) back to the model to fix"
                          >
                            ⚡ Fix these errors
                          </button>
                        )}
                        {m.rebuild && (
                          <button
                            type="button"
                            className="st-msg-act"
                            onClick={() => void run(m.rebuild as string, true, { fullDoc: true })}
                            disabled={busy || !currentHtml}
                            title="Regenerates the whole file with this change — costs a full build"
                          >
                            ⟳ Rebuild the file with this change
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="st-usertext">
                        {m.thumbs && m.thumbs.length > 0 && (
                          <div className="st-msg-thumbs">
                            {m.thumbs.map((th, j) => (
                              <button
                                key={j}
                                type="button"
                                className="st-msg-thumb"
                                onClick={() => setLightbox(th)}
                                title="View image"
                              >
                                <img src={th} alt="attachment" />
                              </button>
                            ))}
                          </div>
                        )}
                        {m.text}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            {busy && (
              <div className="st-turn st-turn--ai">
                <span className="st-turn-av st-turn-av--ai">
                  <Slopling pose="idle" size={30} still />
                </span>
                <div className="st-turn-body">
                  <div className="st-turn-head">
                    <span className="st-turn-name">GameSlop AI</span>
                    {model && <span className="st-ai-model">via {model}</span>}
                  </div>
                  <div className="st-msg st-msg--studio st-building">
                    <span className="st-shimmer">
                      {livePatch ? `Writing patch ${livePatch}…` : 'Cooking up your game…'}
                    </span>
                    <span className="st-count mono">{streamText.length.toLocaleString()} chars</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div
            ref={composeRef}
            className={`st-compose${dragOver ? ' is-drop' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragOver) setDragOver(true)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragOver(false)
            }}
            onDrop={onDropCompose}
          >
            {attachments.length > 0 && (
              <div className="st-attach-row">
                {attachments.map((a) => (
                  <div key={a.id} className={`st-attach st-attach--${a.status}`}>
                    {a.kind === 'image' ? (
                      <button
                        type="button"
                        className="st-attach-img"
                        onClick={() => a.thumbUrl && setLightbox(a.thumbUrl)}
                        disabled={a.status !== 'ready'}
                        title={a.name}
                      >
                        {a.thumbUrl ? <img src={a.thumbUrl} alt={a.name} /> : <span className="st-attach-ph" />}
                        {a.status === 'loading' && <span className="st-attach-spin" />}
                      </button>
                    ) : (
                      <span className="st-attach-file" title={a.name}>
                        <span className="st-attach-fico">{a.status === 'loading' ? '…' : 'TXT'}</span>
                        <span className="st-attach-fname">{a.name}</span>
                      </span>
                    )}
                    {a.status === 'error' && (
                      <span className="st-attach-badge" title={a.error}>
                        !
                      </span>
                    )}
                    <button
                      type="button"
                      className="st-attach-x"
                      onClick={() => removeAttachment(a.id)}
                      aria-label={`Remove ${a.name}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              className="st-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={onPasteCompose}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  onSend()
                }
              }}
              placeholder={hasGame ? 'Describe a change…' : 'a dumb, funny game where…'}
              rows={3}
            />

            <div className="st-compose-bar">
              <button
                type="button"
                className="st-atool"
                onClick={() => imageInputRef.current?.click()}
                title="Attach an image"
                aria-label="Attach an image"
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
              </button>
              <button
                type="button"
                className="st-atool"
                onClick={() => fileInputRef.current?.click()}
                title="Attach a file (image or code/text)"
                aria-label="Attach a file"
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21.44 11.05l-9.19 9.19a5 5 0 0 1-7.07-7.07l9.19-9.19a3 3 0 0 1 4.24 4.24l-9.2 9.19a1 1 0 0 1-1.41-1.41l8.49-8.49" />
                </svg>
              </button>
              <span className="st-spacer" />
              <button
                type="button"
                className={`st-modelchip${anyKey ? '' : ' is-connect'}`}
                onClick={() => (menuOpen ? setMenuOpen(false) : openMenu(anyKey ? 'models' : 'keys'))}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title={anyKey ? 'The menu — pick who cooks, or manage your keys' : 'Connect a model to start cooking'}
              >
                {anyKey ? (
                  <>
                    <span className={`st-dot ${apiKey ? 'ok' : 'off'}`} />
                    <span className="st-modelchip-label mono">{activeEntry?.label ?? model ?? 'pick a model'}</span>
                  </>
                ) : (
                  'Connect a model'
                )}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={menuOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                </svg>
              </button>
              {busy ? (
                <button className="st-sendbtn st-sendbtn--stop" onClick={stop} title="Stop" aria-label="Stop">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="5" y="5" width="14" height="14" rx="2" />
                  </svg>
                </button>
              ) : (
                <button
                  className="st-sendbtn"
                  onClick={onSend}
                  disabled={!prompt.trim() && !attachments.some((a) => a.status === 'ready')}
                  title={hasGame ? 'Update — ⌘/Ctrl+Enter' : 'Build — ⌘/Ctrl+Enter'}
                  aria-label={hasGame ? 'Update' : 'Build'}
                >
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                </button>
              )}
            </div>

            {menuOpen && (
              <div
                className="st-menu-pop"
                role="dialog"
                aria-label="The menu — pick a model or manage keys"
                style={{ maxHeight: menuMaxH }}
              >
                <div className="st-menu-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={menuTab === 'models'}
                    className={`st-menu-tab${menuTab === 'models' ? ' is-on' : ''}`}
                    onClick={() => setMenuTab('models')}
                  >
                    Models
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={menuTab === 'keys'}
                    className={`st-menu-tab${menuTab === 'keys' ? ' is-on' : ''}`}
                    onClick={() => setMenuTab('keys')}
                  >
                    Keys{keyCount > 0 && <span className="st-menu-tabcount">{keyCount}</span>}
                  </button>
                </div>

                {menuTab === 'models' ? (
                  <div className="st-menu-scroll">
                    {!anyKey && (
                      <button type="button" className="st-menu-connect" onClick={() => setMenuTab('keys')}>
                        <span className="st-menu-connect-h">Connect a model to start →</span>
                        <span className="st-menu-connect-p">Paste an API key on the Keys tab — pennies per build, on your own key.</span>
                      </button>
                    )}
                    {(['house', 'fast'] as const).map((sec) => (
                      <div key={sec}>
                        <div className="st-menu-sec">{sec === 'house' ? 'House picks' : 'Fast & cheap'}</div>
                        {MENU.filter((m) => m.section === sec).map((m) => {
                          const ready = !!resolveMenuEntry(m)
                          const active = ready && activeEntry?.id === m.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              className={`st-menu-row${ready ? '' : ' is-dim'}${active ? ' is-active' : ''}`}
                              onClick={() => chooseMenuEntry(m)}
                              title={ready ? `Cook with ${m.label}` : `Add a ${getProvider(m.providerId).label} key to use ${m.label}`}
                            >
                              <span className="st-menu-pv">{PROVIDER_MARK[m.providerId] ?? 'API'}</span>
                              <span className="st-menu-body">
                                <span className="st-menu-name mono">
                                  {m.label}
                                  {m.badge && <span className="st-menu-badge">{m.badge}</span>}
                                  {m.vision && <span className="st-menu-tag">vision</span>}
                                </span>
                                <span className="st-menu-blurb">{m.blurb}</span>
                              </span>
                              <span className="st-menu-meta">
                                <span className="st-menu-bolts" title={`Speed ${m.speed}/3`}>
                                  {'⚡'.repeat(m.speed)}
                                  <span className="st-menu-bolts-off">{'⚡'.repeat(3 - m.speed)}</span>
                                </span>
                                <span className="st-menu-cost mono" title="Roughly what it costs you per generation — billed by your provider, never GameSlop">
                                  {'$'.repeat(m.cost)}
                                </span>
                                {ready ? (
                                  active ? (
                                    <span className="st-menu-on">✓ cooking</span>
                                  ) : (
                                    <span className="st-menu-ready">
                                      <span className="st-menu-rdot" />
                                      ready
                                    </span>
                                  )
                                ) : (
                                  <span className="st-menu-addkey">🔒 connect</span>
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    ))}
                    <button
                      type="button"
                      className={`st-menu-off${providerId === 'custom' ? ' is-active' : ''}`}
                      onClick={() => {
                        setMenuTab('keys')
                        setCustomOpen(true)
                      }}
                    >
                      <span>
                        <strong>Off-menu</strong> — any model id, OpenRouter&apos;s hundreds, or your own endpoint
                      </span>
                      <span className="st-menu-off-arrow">→</span>
                    </button>
                  </div>
                ) : (
                  <div className="st-menu-scroll">
                    <div className="st-keys-intro">
                      <strong>Bring your own AI.</strong> Paste a key from any provider — we detect and verify it, then unlock its models.
                    </div>
                    <div className="st-keys-paste">
                      <input
                        ref={keyPasteInputRef}
                        className="st-keys-input mono"
                        type="password"
                        value={keyPaste}
                        onChange={(e) => onKeyPaste(e.target.value)}
                        placeholder="Paste any API key — sk-…, sk-ant-…, AIza…, sk-or-…, gsk_…"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      {keyStatus.kind === 'checking' && <div className="st-keys-stat">Verifying your key…</div>}
                      {keyStatus.kind === 'ok' && (
                        <div className="st-keys-stat is-ok">
                          ✓ {keyStatus.label} key verified — {keyStatus.count} model{keyStatus.count === 1 ? '' : 's'} unlocked
                        </div>
                      )}
                      {keyStatus.kind === 'bad' && (
                        <div className="st-keys-stat is-bad">
                          Couldn&apos;t verify that {keyStatus.label} key — double-check it and try again.
                        </div>
                      )}
                      {keyStatus.kind === 'ask' && (
                        <div className="st-keys-ask">
                          <span>We couldn&apos;t tell the provider from that key — which is it?</span>
                          <select
                            className="st-keys-select"
                            defaultValue=""
                            onChange={(e) => e.target.value && void verifyKey(keyPaste, e.target.value)}
                          >
                            <option value="" disabled>
                              Choose provider…
                            </option>
                            {PROVIDERS.filter((p) => !p.custom).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <div className="st-menu-sec">Providers</div>
                    {PROVIDERS.filter((p) => !p.custom).map((p) => {
                      const key = getKey(p.id)
                      const connected = key.trim().length > 0
                      return (
                        <div key={p.id} className="st-keys-row">
                          <span className="st-keys-pv">{PROVIDER_MARK[p.id] ?? 'API'}</span>
                          <span className="st-keys-rbody">
                            <span className="st-keys-rname">{p.label}</span>
                            {connected ? (
                              <span className="st-keys-rmeta is-ok">
                                <span className="st-keys-rdot" />
                                connected · key ends …{key.trim().slice(-4)}
                              </span>
                            ) : (
                              <span className="st-keys-rmeta">{p.note ? p.note.split('.')[0] : 'not connected'}</span>
                            )}
                          </span>
                          {connected ? (
                            <span className="st-keys-ract">
                              <button
                                type="button"
                                className="st-keys-mini"
                                onClick={() => {
                                  setMenuTab('keys')
                                  keyPasteInputRef.current?.focus()
                                }}
                              >
                                Replace
                              </button>
                              <button
                                type="button"
                                className="st-keys-mini is-danger"
                                onClick={() => removeProviderKey(p.id)}
                              >
                                Remove
                              </button>
                            </span>
                          ) : (
                            p.keyUrl && (
                              <a className="st-keys-get" href={p.keyUrl} target="_blank" rel="noopener noreferrer">
                                Get a key ↗
                              </a>
                            )
                          )}
                        </div>
                      )
                    })}

                    <button
                      type="button"
                      className="st-keys-customhead"
                      onClick={() => setCustomOpen((o) => !o)}
                      aria-expanded={customOpen}
                    >
                      <span>Custom OpenAI-compatible endpoint</span>
                      <span>{customOpen ? '▾' : '▸'}</span>
                    </button>
                    {customOpen && (
                      <div className="st-keys-custom">
                        <input
                          className="st-keys-input"
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder="Base URL — https://your-endpoint/v1"
                          spellCheck={false}
                        />
                        <input
                          className="st-keys-input mono"
                          type="password"
                          value={customKey}
                          onChange={(e) => setCustomKey(e.target.value)}
                          placeholder="API key"
                          spellCheck={false}
                          autoComplete="off"
                        />
                        <input
                          className="st-keys-input mono"
                          value={providerId === 'custom' ? model : ''}
                          onChange={(e) => {
                            setModel(e.target.value)
                            modelPinnedRef.current = true
                          }}
                          onFocus={() => providerId !== 'custom' && setModel('')}
                          placeholder="Model id — e.g. mistral-large-latest"
                          spellCheck={false}
                        />
                        {customError && <div className="st-keys-stat is-bad">{customError}</div>}
                        <button
                          type="button"
                          className="st-serve st-serve--sm"
                          onClick={connectCustom}
                          disabled={!baseUrl.trim() || !customKey.trim() || !model.trim() || detecting}
                        >
                          {detecting ? 'Checking…' : 'Connect endpoint'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="st-menu-foot">🔒 Your keys stay in this browser and go straight to the provider — never to GameSlop</div>
              </div>
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={onPickFiles}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.txt,.html,.htm,.js,.jsx,.ts,.tsx,.json,.css,.md,.csv,.svg,.xml"
              multiple
              hidden
              onChange={onPickFiles}
            />
          </div>

          {patches.length > 0 && (
            <>
              {histOpen && (
                <div
                  className="st-hhandle"
                  onPointerDown={(e) =>
                    startResize(e, histRef, 'y', setHistHeight, 84, Math.round(window.innerHeight * 0.55), true)
                  }
                  onDoubleClick={() => setHistHeight(null)}
                  title="Drag to resize the version list · double-click to reset"
                />
              )}
              <div
                ref={histRef}
                className={`st-hist${histOpen && histHeight == null ? ' st-hist--auto' : ''}`}
                style={histOpen && histHeight != null ? { height: histHeight } : undefined}
              >
              <button
                type="button"
                className="st-hist-head"
                onClick={() => setHistOpen((o) => !o)}
                aria-expanded={histOpen}
              >
                <span className="st-hist-chev">{histOpen ? '▾' : '▸'}</span>
                Versions
                <span className="st-hist-count">{patches.length}</span>
              </button>
              {histOpen && (
                <div className="st-hist-list">
                  {[...patches].reverse().map((p) => (
                    <div key={p.n} className="st-hist-row">
                      <span className="st-hist-n mono">#{p.n}</span>
                      <span className="st-hist-label" title={p.prompt}>
                        {p.summary?.title || p.prompt}
                      </span>
                      <span className="st-hist-meta">
                        {VERSION_KIND_LABEL[p.kind ?? 'edit'] ?? 'edit'}
                        {p.at ? ` · ${timeAgo(p.at)}` : ''}
                      </span>
                      {(p.vid != null || (p.at != null && snapAts.has(p.at))) && (
                        <button
                          type="button"
                          className="st-hist-restore"
                          onClick={() => void restorePatch(p)}
                          disabled={busy}
                          title="Roll the game back to this version — the state you leave stays restorable too"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              </div>
            </>
          )}
            </>
          )}
        </div>
        )}

        {chatOpen && (
          <div
            className="st-vhandle"
            onPointerDown={(e) =>
              startResize(e, chatRef, 'x', setChatWidth, 320, Math.max(360, window.innerWidth - 460), false)
            }
            onDoubleClick={() => setChatWidth(440)}
            title="Drag to resize the chat column · double-click to reset"
          />
        )}

        {/* RIGHT — the live preview */}
        <div className="st-preview">
          <div className="st-tools">
            <span className="st-tools-l">
              <span className={`st-dot ${busy ? 'busy' : errorCount ? 'err' : hasGame ? 'ok' : 'off'}`} />
              Live preview
            </span>
            <span className="st-spacer" />
            <button
              className="st-tool"
              onClick={() => setCodeOpen(true)}
              disabled={!hasGame}
              title="View the game's HTML"
            >
              {'</>'} Code
            </button>
            <button
              className="st-tool"
              onClick={() => {
                setPreviewKey((k) => k + 1)
                logStudio('Preview reloaded')
              }}
              disabled={!hasGame}
              title="Re-run"
            >
              ↻ Run
            </button>
            <button
              className="st-serve st-serve--sm"
              onClick={() => void onServe()}
              disabled={!hasGame || serving}
              title={
                !hasGame
                  ? 'Make a game first'
                  : serveKind === 'draft'
                    ? 'Updates your draft with this version — same link, same phone-test QR'
                    : serveKind === 'live'
                      ? "Stages this version in your game's working copy — review it and Serve changes from there"
                      : 'Creates a draft and opens its draft page — Serve it from there'
              }
            >
              {serving
                ? serveKind === 'create'
                  ? 'Creating…'
                  : 'Updating…'
                : serveKind === 'draft'
                  ? 'Update draft →'
                  : serveKind === 'live'
                    ? 'Review changes →'
                    : 'Create draft →'}
            </button>
          </div>

          <div className="st-frame">
            {hasGame ? (
              <GamePlayer
                key={previewKey}
                game={studioGame}
                sizeMode="auto_fit"
                detectShape
                fitContainer
                errorBeacon
                popoutHref="/play-studio"
                onMeasure={() => {}}
              />
            ) : busy ? (
              <pre className="st-streaming mono">{streamText.slice(-1400) || 'Thinking…'}</pre>
            ) : (
              <div className="st-empty">
                <div className="st-empty-orb" />
                <p>Your game appears here.</p>
                <p className="st-empty-sub">Write an idea on the left and press Build.</p>
              </div>
            )}
          </div>

          {consoleOpen && (
            <div
              className="st-chandle"
              onPointerDown={(e) =>
                startResize(e, consoleRef, 'y', setConsoleHeight, 90, Math.round(window.innerHeight * 0.7), true)
              }
              onDoubleClick={() => setConsoleHeight(166)}
              title="Drag to resize the console · double-click to reset"
            />
          )}
          <div
            ref={consoleRef}
            className={`st-console${consoleOpen ? '' : ' is-collapsed'}`}
            style={consoleOpen ? { height: consoleHeight } : undefined}
          >
            <div className="st-console-tabs">
              <button
                type="button"
                className="st-cchev"
                onClick={() => setConsoleOpen((o) => !o)}
                title={consoleOpen ? 'Collapse console' : 'Expand console'}
                aria-expanded={consoleOpen}
              >
                {consoleOpen ? '▾' : '▸'}
              </button>
              <button
                type="button"
                className={`st-ctab${consoleTab === 'console' ? ' is-on' : ''}`}
                onClick={() => {
                  setConsoleTab('console')
                  setConsoleOpen(true)
                }}
              >
                Console
              </button>
              <button
                type="button"
                className={`st-ctab${consoleTab === 'problems' ? ' is-on' : ''}`}
                onClick={() => {
                  setConsoleTab('problems')
                  setConsoleOpen(true)
                }}
              >
                Problems
                {problems.length > 0 && <span className="st-ctab-n">{problems.length}</span>}
              </button>
              {!consoleOpen && errorCount === 0 && <span className="st-console-okmini">✓ all good</span>}
              <span className="st-spacer" />
              {lastError && (
                <button className="st-fix" onClick={() => fixError(lastError.message)} disabled={busy}>
                  ⚡ Fix last error
                </button>
              )}
              {consoleOpen && (
                <button className="st-cclear" onClick={() => setLogs([])} disabled={logs.length === 0}>
                  Clear
                </button>
              )}
            </div>
            {consoleOpen && (
            <div className="st-console-body mono">
              {consoleView.length === 0 ? (
                <div className="st-console-ok">
                  <span className="st-console-ok-dot" />
                  {consoleTab === 'problems'
                    ? 'All good — no unresolved errors.'
                    : hasGame
                      ? 'No output yet.'
                      : 'Console ready. Build a game to see it come alive.'}
                </div>
              ) : (
                consoleView.slice(-60).map((l, i) => (
                  <div key={i} className={`st-logline st-logline--${l.level}`}>
                    <span className="st-logtime">{fmtClock(l.at)}</span>
                    <span className="st-logtag">{LOG_TAG[l.level]}</span>
                    <span className="st-logmsg">{l.message}</span>
                  </div>
                ))
              )}
            </div>
            )}
          </div>
        </div>
      </div>
          </>
        )}
      </div>

      {flash && <div className="st-flash">{flash}</div>}

      {lightbox && (
        <div className="st-lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="attachment" onClick={(e) => e.stopPropagation()} />
          <button className="st-lightbox-x" onClick={() => setLightbox(null)} aria-label="Close">
            ×
          </button>
        </div>
      )}

      {searchOpen && (
        <div className="st-search-wrap" onClick={() => setSearchOpen(false)}>
          <div className="st-search" onClick={(e) => e.stopPropagation()}>
            <div className="st-search-in">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M21 21l-4.3-4.3" />
              </svg>
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your games…"
                aria-label="Search your games"
              />
            </div>
            <div className="st-search-list">
              {!user ? (
                <div className="st-search-empty">Log in to search your saved games.</div>
              ) : searchList.length === 0 ? (
                <div className="st-search-empty">
                  {query.trim() ? `No games match “${query.trim()}”.` : 'No saved games yet.'}
                </div>
              ) : (
                searchList.map((p) => {
                  const stt = projStateOf(p, projectGames)
                  const g = p.game_id ? projectGames[p.game_id] : undefined
                  const cover = g?.cover_url ?? null
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="st-search-row"
                      onClick={() => loadProject(p)}
                    >
                      <span className={`st-search-cov${cover ? '' : ' is-empty'}`}>
                        {cover && <img src={cover} alt="" loading="lazy" />}
                      </span>
                      <span className="st-search-body">
                        <span className="st-search-title">{p.title || 'Untitled slop'}</span>
                        <span className="st-search-meta">
                          {stt.label} · edited {timeAgo(new Date(p.updated_at).getTime())}
                        </span>
                      </span>
                    </button>
                  )
                })
              )}
            </div>
            <div className="st-search-hint">
              <span>Open a game to keep building</span>
              <span className="st-spacer" />
              <span>esc to close</span>
            </div>
          </div>
        </div>
      )}

      {codeOpen && (
        <div className="st-modal-wrap" onClick={() => setCodeOpen(false)}>
          <div className="st-modal st-code-modal" role="dialog" aria-modal="true" aria-label="Game code" onClick={(e) => e.stopPropagation()}>
            <div className="st-code-head">
              <h2>Game code</h2>
              <span className="st-code-size mono">{(currentHtml.length / 1024).toFixed(1)} KB · read-only</span>
              <span className="st-spacer" />
              <button
                className="st-tool"
                onClick={() => {
                  navigator.clipboard
                    ?.writeText(currentHtml)
                    .then(() => setFlash('Code copied to clipboard.'))
                    .catch(() => setFlash('Copy failed — select and copy manually.'))
                }}
              >
                Copy
              </button>
              <button className="st-ghost" onClick={() => setCodeOpen(false)}>
                Close
              </button>
            </div>
            <pre className="st-code-body mono">{currentHtml}</pre>
            <p className="st-code-note">
              Edits happen through the chat — describe a change and your model rewrites the file.
              A full in-browser code editor is coming.
            </p>
          </div>
        </div>
      )}

    </div>
  )
}

const STUDIO_CSS = `
.studio{--st-glow:rgba(188,210,59,.55);color:var(--text);position:fixed;inset:0;display:flex;overflow:hidden}
.studio .mono{font-family:'JetBrains Mono',ui-monospace,monospace}
.st-rail-brand{display:flex;align-items:center;gap:8px;text-decoration:none;color:var(--text);font-size:18px;white-space:nowrap}
.st-rail-slopling{flex:none}
.st-rail-wm{flex:none}
.st-rail-brand .st-brandtag{color:var(--cursed);font-family:'Bricolage Grotesque',sans-serif;font-weight:800;font-size:12px;margin-left:1px}
/* project strip — the old top bar's identity row, folded into the chat column */
.st-projstrip{display:flex;align-items:center;gap:9px;padding:12px 16px 0;flex:none}
.st-ptitle{flex:1;min-width:0;background:transparent;border:0;border-bottom:1px solid transparent;color:var(--text);font-family:'Bricolage Grotesque',sans-serif;font-weight:700;font-size:16px;padding:2px 0}
.st-ptitle:hover{border-bottom-color:var(--border)}
.st-ptitle:focus{outline:none;border-bottom-color:var(--slop)}
.st-ptitle::placeholder{color:var(--text-dim)}
.st-spacer{flex:1}
.st-dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:7px;background:#5a6047}
.st-dot.ok{background:var(--slop);box-shadow:0 0 8px -1px var(--st-glow)}
.st-dot.off{background:#7a5252}
.st-dot.busy{background:var(--cursed);box-shadow:0 0 8px -1px rgba(168,85,247,.7)}
.st-dot.err{background:#f0512e}
.st-serve{background:linear-gradient(180deg,#d7e85e,#a4c22c);border:1px solid #e2f06a;color:#11160a;font-weight:800;font-size:14px;padding:9px 18px;border-radius:10px;cursor:pointer;box-shadow:0 0 22px -6px var(--st-glow),inset 0 1px 0 rgba(255,255,255,.45)}
.st-serve:hover:not(:disabled){background:linear-gradient(180deg,#e2f06a,#a9c531);box-shadow:0 0 30px -4px var(--st-glow),inset 0 1px 0 rgba(255,255,255,.5)}
.st-serve:disabled{opacity:.4;cursor:not-allowed;box-shadow:none}
.st-body{flex:1;min-height:0;display:flex}
.st-main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
/* LEFT RAIL — the collapsible app sidebar */
.st-rail{flex:none;width:66px;display:flex;flex-direction:column;align-items:stretch;gap:2px;padding:10px 8px;border-right:1px solid var(--border);background:#10130b;overflow:hidden}
.st-rail.is-open{width:304px}
.st-rail-head{display:flex;align-items:center;gap:10px;height:52px;padding:0 2px;margin-bottom:6px}
.st-railtoggle{flex:none;width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:transparent;border:0;border-radius:10px;color:var(--text-dim);cursor:pointer}
.st-railtoggle:hover{background:rgba(255,255,255,.06);color:var(--text)}
.st-rail.is-open .st-railtoggle{margin-left:auto}
.st-rail:not(.is-open) .st-rail-head{justify-content:center}
.st-navbtn{position:relative;display:flex;align-items:center;gap:13px;width:100%;height:46px;padding:0 11px;background:transparent;border:0;border-radius:10px;color:var(--text-dim);cursor:pointer;text-decoration:none;font-family:inherit;font-size:16px;font-weight:500;text-align:left}
.st-navbtn:hover:not(:disabled){background:rgba(255,255,255,.05);color:var(--text)}
.st-navbtn.is-on{background:rgba(188,210,59,.1);color:var(--slop)}
.st-navbtn:disabled{cursor:not-allowed}
.st-navbtn.is-soon{opacity:.4}
.st-navico{flex:none;width:26px;height:26px;display:flex;align-items:center;justify-content:center}
.st-navlabel{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st-navcount{margin-left:auto;flex:none;background:rgba(188,210,59,.16);color:var(--slop);font-size:11px;font-weight:700;border-radius:999px;padding:1px 7px}
.st-navkbd{margin-left:auto;flex:none;font-family:'JetBrains Mono',monospace;font-size:10px;color:var(--text-dim);border:1px solid var(--border);border-radius:5px;padding:1px 5px}
.st-navsoon{margin-left:auto;flex:none;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-dim);border:1px solid var(--border);border-radius:5px;padding:1px 6px}
.st-rail:not(.is-open) .st-navbtn{justify-content:center;padding:0}
.st-rail:not(.is-open) .st-navlabel,.st-rail:not(.is-open) .st-navcount,.st-rail:not(.is-open) .st-navkbd,.st-rail:not(.is-open) .st-navsoon{display:none}
.st-rail-div{height:1px;background:var(--border);margin:7px 8px}
.st-rail-sec{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--text-dim);padding:14px 12px 6px;white-space:nowrap;overflow:hidden}
.st-rail-recents{display:flex;flex-direction:column;gap:1px;overflow-y:auto;max-height:38vh;min-height:0}
.st-recent{display:flex;align-items:center;gap:11px;width:100%;padding:8px 9px;background:transparent;border:0;border-radius:8px;color:var(--text);cursor:pointer;text-align:left}
.st-recent:hover{background:rgba(255,255,255,.05)}
.st-recent.is-current{background:rgba(188,210,59,.08)}
.st-recent-cov{flex:none;width:32px;height:24px;border-radius:5px;overflow:hidden;background:#0b0d07;border:1px solid var(--border);display:flex}
.st-recent-cov img{width:100%;height:100%;object-fit:cover}
.st-recent-cov.is-empty{background:radial-gradient(circle at 40% 30%,#2f7d1f,#12150c)}
.st-recent-title{flex:1;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)}
.st-recent-dot{flex:none;width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 6px -1px currentColor}
.st-dotstate--progress{color:#8b9173}
.st-dotstate--draft{color:#e8c15a}
.st-dotstate--served{color:var(--slop)}
.st-dotstate--unlisted{color:#c9a4f7}
.st-dotstate--removed{color:#f0876a}
.st-railuser{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:10px;margin-top:2px}
.st-railuser-av{flex:none;width:30px;height:30px;border-radius:8px;overflow:hidden;background:#241d2f;border:1px solid rgba(168,85,247,.4);display:flex;align-items:center;justify-content:center;font-family:'Bricolage Grotesque',sans-serif;font-weight:800;color:#d9c4f5;font-size:14px}
.st-railuser-av img{width:100%;height:100%;object-fit:cover}
.st-railuser-name{font-size:15px;font-weight:500;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-rail:not(.is-open) .st-railuser{justify-content:center;padding:7px 0}
.st-rail:not(.is-open) .st-railuser-name{display:none}
/* GAMES HUB — full-page card grid */
.st-hub{flex:1;min-height:0;overflow-y:auto;background:radial-gradient(760px 340px at 72% -12%,rgba(168,85,247,.06),transparent 60%),#101208}
.st-hub-inner{max-width:1160px;margin:0 auto;padding:34px 34px 64px}
.st-hub-head{display:flex;align-items:center;gap:14px;margin-bottom:20px}
.st-hub-title{font-family:'Bricolage Grotesque',sans-serif;font-size:30px;font-weight:800;margin:0}
.st-hub-sort{display:flex;align-items:center;gap:8px;color:var(--text-dim);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.st-hub-sort select{background:#161910;border:1px solid var(--border);border-radius:9px;color:var(--text);font-size:13px;padding:7px 10px;font-family:inherit;text-transform:none;letter-spacing:0;font-weight:500}
.st-serve--sm{padding:8px 15px;font-size:13px}
.st-hub-searchbar{display:flex;align-items:center;gap:11px;background:#161910;border:1px solid var(--border);border-radius:12px;padding:12px 15px;margin-bottom:22px}
.st-hub-searchbar svg{color:var(--text-dim);flex:none}
.st-hub-searchbar input{flex:1;background:transparent;border:0;color:var(--text);font-size:15px;font-family:inherit}
.st-hub-searchbar input:focus{outline:none}
.st-hub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px}
.st-hub-empty{display:flex;flex-direction:column;align-items:flex-start;gap:15px;color:var(--text-dim);font-size:15px;padding:44px 4px}
.st-hub-empty p{margin:0}
.st-card-row{display:flex;align-items:center;gap:6px}
.st-card-row .st-card-title{flex:1;min-width:0}
.st-card-menu-wrap{position:relative;flex:none}
.st-card-menu{width:26px;height:26px;display:flex;align-items:center;justify-content:center;background:transparent;border:0;border-radius:7px;color:var(--text-dim);font-size:18px;line-height:1;cursor:pointer}
.st-card-menu:hover{background:rgba(255,255,255,.07);color:var(--text)}
.st-menu{position:absolute;top:30px;right:0;z-index:8;min-width:172px;background:#1b1f13;border:1px solid var(--border);border-radius:11px;padding:5px;box-shadow:0 18px 44px -16px rgba(0,0,0,.85);display:flex;flex-direction:column;gap:1px}
.st-menu button,.st-menu a{display:flex;align-items:center;width:100%;background:transparent;border:0;border-radius:7px;color:var(--text);font-size:13px;font-weight:500;padding:8px 10px;cursor:pointer;text-align:left;text-decoration:none;font-family:inherit}
.st-menu button:hover,.st-menu a:hover{background:rgba(255,255,255,.06)}
.st-menu-div{height:1px;background:var(--border);margin:4px 2px}
.st-menu-del{color:#f0876a}
.st-menu-del:hover{background:rgba(240,81,46,.12)}
/* ⌘K SEARCH PALETTE */
.st-search-wrap{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;z-index:70;padding:12vh 20px 20px}
.st-search{width:560px;max-width:100%;background:#161910;border:1px solid var(--border);border-radius:16px;overflow:hidden;box-shadow:0 30px 70px -24px rgba(0,0,0,.9)}
.st-search-in{display:flex;align-items:center;gap:11px;padding:15px 18px;border-bottom:1px solid var(--border)}
.st-search-in svg{color:var(--text-dim);flex:none}
.st-search-in input{flex:1;background:transparent;border:0;color:var(--text);font-size:16px;font-family:inherit}
.st-search-in input:focus{outline:none}
.st-search-list{max-height:52vh;overflow-y:auto;padding:6px}
.st-search-row{display:flex;align-items:center;gap:12px;width:100%;background:transparent;border:0;border-radius:10px;padding:9px 11px;cursor:pointer;text-align:left}
.st-search-row:hover{background:rgba(255,255,255,.05)}
.st-search-cov{flex:none;width:46px;height:34px;border-radius:6px;overflow:hidden;background:#0b0d07;border:1px solid var(--border);display:flex}
.st-search-cov img{width:100%;height:100%;object-fit:cover}
.st-search-cov.is-empty{background:radial-gradient(circle at 40% 30%,#2f7d1f,#12150c)}
.st-search-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.st-search-title{font-size:14px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-search-meta{font-size:12px;color:var(--text-dim)}
.st-search-empty{padding:28px;text-align:center;color:var(--text-dim);font-size:14px}
.st-search-hint{display:flex;gap:16px;padding:10px 16px;border-top:1px solid var(--border);font-size:11px;color:var(--text-dim)}
.st-chat{flex:none;width:var(--st-chat-w,440px);display:flex;flex-direction:column;border-right:1px solid var(--border);min-height:0;background:#161910}
/* resize gutters — drag to size a pane, hover tints, iframe pointer-events killed mid-drag */
.st-vhandle{flex:none;width:7px;cursor:col-resize;background:transparent;position:relative;z-index:3;transition:background .12s}
.st-vhandle:hover,.st-vhandle:active{background:rgba(188,210,59,.18)}
.st-hhandle,.st-chandle{flex:none;height:7px;cursor:row-resize;background:transparent;position:relative;z-index:3;transition:background .12s}
.st-hhandle:hover,.st-hhandle:active,.st-chandle:hover,.st-chandle:active{background:rgba(188,210,59,.18)}
body.st-resizing{user-select:none!important}
body.st-resizing iframe{pointer-events:none!important}
.st-stream{flex:1;overflow-y:auto;padding:20px 20px;display:flex;flex-direction:column;gap:13px}
.st-hello-h{font-family:'Bricolage Grotesque',sans-serif;font-weight:700;font-size:23px;margin:6px 0 5px}
.st-hello-p{color:var(--text-dim);font-size:15.5px;margin:0 0 18px;line-height:1.5}
.st-hello-connect{display:flex;flex-direction:column;gap:5px;text-align:left;background:rgba(188,210,59,.06);border:1px solid rgba(188,210,59,.35);border-radius:12px;padding:12px 14px;cursor:pointer;font-family:inherit}
.st-hello-connect:hover{border-color:var(--slop);background:rgba(188,210,59,.1)}
.st-hello-connect-h{font-weight:700;font-size:14px;color:var(--slop)}
.st-hello-connect-p{font-size:12.5px;line-height:1.5;color:var(--text-dim)}
.st-msg{font-size:15.5px;line-height:1.5;padding:12px 16px;border-radius:13px;max-width:94%}
.st-msg--studio{align-self:flex-start;background:rgba(168,85,247,.1);border:1px solid rgba(168,85,247,.28);color:#ece0fb}
.st-msg.is-bad{background:rgba(240,81,46,.1);border-color:rgba(240,81,46,.35);color:#fbd6cb}
/* Chat turns — a linear conversation: avatar + name/time header. The AI's text sits in a pill
   card (with a checkmark changelog); the user's text is plain, like the mockup. */
.st-turn{display:flex;gap:11px;max-width:100%;align-self:stretch}
.st-turn-av{flex:none;width:34px;height:34px;border-radius:9px;overflow:hidden;display:flex;align-items:center;justify-content:center}
.st-turn-av--ai{background:linear-gradient(180deg,#1e2414,#161910);border:1px solid rgba(188,210,59,.35);box-shadow:0 0 12px -6px var(--st-glow)}
.st-turn--ai.is-bad .st-turn-av{opacity:.7}
.st-turn-av--user{background:#241d2f;border:1px solid rgba(168,85,247,.4)}
.st-turn-av--user img{width:100%;height:100%;object-fit:cover}
.st-turn-av-fallback{font-family:'Bricolage Grotesque',sans-serif;font-weight:800;font-size:15px;color:#d9c4f5}
.st-turn-body{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}
.st-turn-head{display:flex;align-items:baseline;gap:9px;padding-left:1px}
.st-turn-name{font-family:'Bricolage Grotesque',sans-serif;font-weight:700;font-size:14px;color:var(--text)}
.st-turn--ai .st-turn-name{color:var(--slop)}
.st-ai-model{font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--text-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px}
.st-turn-time{color:var(--text-dim);font-size:11.5px;flex:none}
.st-turn .st-msg{max-width:100%;align-self:stretch}
.st-usertext{color:#e9f1d6;font-size:15.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
/* AI changelog card (title + checkmark bullets + patch footer) */
.st-sum-title{font-weight:600;color:#f4ffd9}
.st-sum-list{list-style:none;margin:7px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.st-sum-list li{display:flex;gap:8px;align-items:flex-start;font-size:14.5px;line-height:1.4;color:#e6efce}
.st-sum-check{color:var(--slop);font-weight:800;flex:none;margin-top:1px}
.st-patch-foot{margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08);font-size:12px;color:var(--slop);font-weight:600}
.st-msg-act{display:inline-flex;align-items:center;gap:6px;margin-top:10px;margin-right:8px;background:rgba(188,210,59,.08);border:1px solid rgba(188,210,59,.4);color:var(--slop);font-family:inherit;font-size:13px;font-weight:700;border-radius:9px;padding:7px 12px;cursor:pointer}
.st-msg-act:hover:not(:disabled){background:rgba(188,210,59,.15);border-color:var(--slop)}
.st-msg-act:disabled{opacity:.5;cursor:default}
.st-hello-ai{display:flex;align-items:center;gap:9px;margin-bottom:12px}
/* chat panel tabs (AI Copilot / Notes) */
.st-chattabs{display:flex;gap:2px;padding:7px 12px 0;border-bottom:1px solid var(--border);flex:none}
.st-chattab{background:transparent;border:0;border-bottom:2px solid transparent;color:var(--text-dim);font-size:13px;font-weight:700;padding:8px 12px 9px;cursor:pointer;letter-spacing:.02em}
.st-chattab:hover{color:var(--text)}
.st-chattab.is-on{color:var(--text);border-bottom-color:var(--slop)}
.st-notes-wrap{flex:1;min-height:0;display:flex;padding:14px 16px}
.st-notes{flex:1;resize:none;background:#0f1109;border:1px solid var(--border);border-radius:12px;color:var(--text);font-family:inherit;font-size:15px;line-height:1.6;padding:14px 15px}
.st-notes:focus{outline:none;border-color:var(--slop)}
.st-notes::placeholder{color:var(--text-dim)}
/* attached images shown inside a chat turn + the fullscreen lightbox */
.st-msg-thumbs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
.st-msg-thumb{padding:0;border:1px solid rgba(188,210,59,.3);border-radius:8px;overflow:hidden;background:#0b0d07;cursor:pointer;line-height:0}
.st-msg-thumb img{display:block;max-width:120px;max-height:120px;object-fit:cover}
.st-msg-thumb:hover{border-color:var(--slop)}
.st-lightbox{position:fixed;inset:0;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;z-index:80;padding:32px;cursor:zoom-out}
.st-lightbox img{max-width:100%;max-height:100%;border-radius:10px;box-shadow:0 20px 60px -20px rgba(0,0,0,.9);cursor:default}
.st-lightbox-x{position:fixed;top:18px;right:22px;width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);color:#fff;font-size:24px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}
.st-lightbox-x:hover{background:rgba(255,255,255,.16)}
.st-building{display:flex;align-items:center;gap:10px}
.st-shimmer{background:linear-gradient(90deg,#a855f7,#ece7d6,#a855f7);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:st-sh 1.4s linear infinite;font-weight:600}
@keyframes st-sh{to{background-position:-200% 0}}
.st-count{color:var(--text-dim);font-size:11px}
.st-compose{position:relative;display:flex;flex-direction:column;gap:9px;margin:12px 16px;padding:11px 13px;border:1px solid var(--border);border-radius:15px;background:#0f1109}
/* the composer model chip — where the model choice lives now (the menu's anchor) */
.st-modelchip{display:inline-flex;align-items:center;gap:7px;max-width:190px;background:rgba(255,255,255,.03);border:1px solid var(--border);border-radius:999px;color:var(--text);font-size:12.5px;font-weight:700;padding:6px 11px;cursor:pointer;font-family:inherit;white-space:nowrap}
.st-modelchip:hover{border-color:#4a5236}
.st-modelchip .st-dot{margin-right:0}
.st-modelchip-label{font-size:12px;overflow:hidden;text-overflow:ellipsis;max-width:120px}
.st-modelchip.is-connect{background:rgba(188,210,59,.1);border-color:rgba(188,210,59,.5);color:#dcecb0}
.st-modelchip.is-connect:hover{background:rgba(188,210,59,.16);border-color:var(--slop)}
/* THE MENU — the model-first picker popover */
.st-menu-pop{position:absolute;bottom:calc(100% + 10px);left:-1px;right:-1px;z-index:24;background:#161910;border:1px solid #3a4128;border-radius:14px;box-shadow:0 26px 60px -18px rgba(0,0,0,.9);display:flex;flex-direction:column;max-height:min(600px,calc(100vh - 130px));overflow:hidden}
.st-menu-tabs{flex:none;display:flex;gap:4px;padding:8px 8px 0;border-bottom:1px solid #242a18}
.st-menu-tab{background:transparent;border:0;border-bottom:2px solid transparent;color:var(--text-dim);font-family:inherit;font-size:13.5px;font-weight:700;padding:8px 12px 9px;margin-bottom:-1px;cursor:pointer;display:flex;align-items:center;gap:6px}
.st-menu-tab:hover{color:var(--text)}
.st-menu-tab.is-on{color:var(--slop);border-bottom-color:var(--slop)}
.st-menu-tabcount{background:rgba(188,210,59,.16);color:var(--slop);font-size:10px;font-weight:800;border-radius:999px;padding:1px 6px;min-width:16px;text-align:center}
.st-menu-scroll{flex:1;min-height:0;overflow-y:auto;padding:4px}
.st-menu-connect{display:flex;flex-direction:column;gap:3px;width:100%;text-align:left;background:rgba(188,210,59,.07);border:1px solid rgba(188,210,59,.32);border-radius:10px;padding:10px 12px;margin:4px 4px 8px;cursor:pointer;font-family:inherit;width:calc(100% - 8px)}
.st-menu-connect:hover{border-color:var(--slop);background:rgba(188,210,59,.11)}
.st-menu-connect-h{font-weight:800;font-size:13px;color:var(--slop)}
.st-menu-connect-p{font-size:11.5px;line-height:1.4;color:#a8ae92}
.st-menu-sec{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text-dim);padding:8px 12px 3px}
.st-menu-row{display:flex;align-items:center;gap:11px;width:100%;padding:8px 11px;background:transparent;border:0;border-radius:9px;cursor:pointer;text-align:left;font-family:inherit}
.st-menu-row:hover{background:rgba(255,255,255,.04)}
.st-menu-row.is-active{background:rgba(188,210,59,.08)}
.st-menu-row.is-dim .st-menu-name,.st-menu-row.is-dim .st-menu-blurb,.st-menu-row.is-dim .st-menu-pv{opacity:.45}
.st-menu-pv{flex:none;width:36px;height:22px;border:1px solid #3a4128;border-radius:5px;font-size:9px;font-weight:700;display:flex;align-items:center;justify-content:center;color:#b4bb9a;letter-spacing:.04em}
.st-menu-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.st-menu-name{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;color:var(--text);overflow:hidden;white-space:nowrap}
.st-menu-badge{flex:none;font-size:9px;font-weight:700;letter-spacing:.05em;background:rgba(188,210,59,.15);color:var(--slop);border:1px solid rgba(188,210,59,.4);border-radius:999px;padding:1px 7px;font-family:'Inter',sans-serif}
.st-menu-tag{flex:none;font-size:9px;font-weight:700;letter-spacing:.05em;color:var(--text-dim);border:1px solid var(--border);border-radius:999px;padding:1px 6px;font-family:'Inter',sans-serif}
.st-menu-blurb{font-size:12px;color:#a8ae92;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-menu-meta{flex:none;display:flex;align-items:center;gap:9px;font-size:12px;color:var(--text-dim)}
.st-menu-bolts{font-size:10px;letter-spacing:-1px}
.st-menu-bolts-off{opacity:.22}
.st-menu-cost{font-size:11px;font-weight:700;color:#b4bb9a}
.st-menu-ready{display:flex;align-items:center;gap:5px;font-size:10.5px;font-weight:700;color:var(--slop)}
.st-menu-rdot{width:6px;height:6px;border-radius:50%;background:var(--slop);box-shadow:0 0 6px -1px var(--st-glow)}
.st-menu-on{display:flex;align-items:center;gap:4px;color:var(--slop);font-weight:800;font-size:11px;white-space:nowrap}
.st-menu-addkey{font-size:10.5px;font-weight:700;color:#dcecb0;border:1px solid rgba(188,210,59,.4);border-radius:7px;padding:3px 9px;background:rgba(188,210,59,.1);white-space:nowrap}
.st-menu-row:hover .st-menu-addkey{background:rgba(188,210,59,.18);border-color:var(--slop)}
.st-menu-off{display:flex;align-items:center;gap:9px;width:100%;padding:10px 12px;margin-top:2px;background:transparent;border:0;border-top:1px solid #242a18;color:#a8ae92;font-size:12.5px;cursor:pointer;text-align:left;font-family:inherit}
.st-menu-off:hover{background:rgba(255,255,255,.04);color:var(--text)}
.st-menu-off.is-active{background:rgba(188,210,59,.06)}
.st-menu-off strong{color:var(--text);font-weight:600}
.st-menu-off-arrow{margin-left:auto}
.st-menu-foot{flex:none;display:flex;align-items:center;gap:7px;font-size:10.5px;color:#77805f;padding:8px 12px 10px;border-top:1px solid #242a18}
/* KEYS TAB */
.st-keys-intro{font-size:12.5px;line-height:1.5;color:#a8ae92;padding:8px 10px 4px}
.st-keys-intro strong{color:var(--text);font-weight:700}
.st-keys-paste{padding:6px 6px 4px}
.st-keys-input{width:100%;background:#0e120a;border:1px solid #3a4128;border-radius:9px;color:var(--text);font-size:13px;padding:10px 12px;font-family:inherit}
.st-keys-input:focus{outline:none;border-color:var(--slop)}
.st-keys-input::placeholder{color:#5f6647}
.st-keys-custom .st-keys-input{margin-bottom:7px}
.st-keys-stat{font-size:12px;padding:7px 4px 2px;color:var(--text-dim)}
.st-keys-stat.is-ok{color:var(--slop);font-weight:700}
.st-keys-stat.is-bad{color:#f0a58e}
.st-keys-ask{display:flex;flex-direction:column;gap:6px;padding:8px 4px 2px;font-size:12px;color:#e8c15a}
.st-keys-select{background:#0e120a;border:1px solid #3a4128;border-radius:8px;color:var(--text);font-size:13px;padding:8px 10px;font-family:inherit}
.st-keys-row{display:flex;align-items:center;gap:11px;padding:9px 10px;border-top:1px solid #1e2414}
.st-keys-pv{flex:none;width:36px;height:22px;border:1px solid #3a4128;border-radius:5px;font-size:9px;font-weight:700;display:flex;align-items:center;justify-content:center;color:#b4bb9a;letter-spacing:.04em;font-family:'JetBrains Mono',monospace}
.st-keys-rbody{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.st-keys-rname{font-size:13.5px;font-weight:600;color:var(--text)}
.st-keys-rmeta{font-size:11.5px;color:#77805f;display:flex;align-items:center;gap:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-keys-rmeta.is-ok{color:var(--slop)}
.st-keys-rdot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--slop);box-shadow:0 0 6px -1px var(--st-glow)}
.st-keys-ract{flex:none;display:flex;gap:5px}
.st-keys-mini{background:transparent;border:1px solid #3a4128;border-radius:7px;color:#b4bb9a;font-size:11.5px;font-weight:600;padding:4px 9px;cursor:pointer;font-family:inherit}
.st-keys-mini:hover{border-color:#4a5236;color:var(--text)}
.st-keys-mini.is-danger{color:#e0876a;border-color:rgba(240,81,46,.3)}
.st-keys-mini.is-danger:hover{background:rgba(240,81,46,.1);border-color:rgba(240,81,46,.5)}
.st-keys-get{flex:none;color:var(--slop);font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap}
.st-keys-get:hover{text-decoration:underline}
.st-keys-customhead{display:flex;align-items:center;justify-content:space-between;width:100%;background:transparent;border:0;border-top:1px solid #242a18;color:#a8ae92;font-size:12.5px;font-weight:600;padding:11px 10px;cursor:pointer;text-align:left;font-family:inherit;margin-top:4px}
.st-keys-customhead:hover{color:var(--text)}
.st-keys-custom{display:flex;flex-direction:column;gap:0;padding:2px 8px 10px}
.st-keys-custom .st-serve{margin-top:3px}
.st-compose:focus-within{border-color:var(--slop)}
.st-compose.is-drop{background:rgba(188,210,59,.06);box-shadow:inset 0 0 0 2px var(--slop)}
.st-compose-bar{display:flex;align-items:center;gap:8px}
.st-atool{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;background:transparent;border:1px solid transparent;border-radius:9px;color:var(--text-dim);cursor:pointer}
.st-atool:hover{border-color:var(--border);color:var(--slop);background:rgba(255,255,255,.03)}
.st-sendbtn{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:50%;background:linear-gradient(180deg,#d7e85e,#a4c22c);border:1px solid #e2f06a;color:#11160a;cursor:pointer;box-shadow:0 0 16px -6px var(--st-glow),inset 0 1px 0 rgba(255,255,255,.4)}
.st-sendbtn:hover:not(:disabled){box-shadow:0 0 22px -4px var(--st-glow),inset 0 1px 0 rgba(255,255,255,.5)}
.st-sendbtn:disabled{opacity:.6;cursor:not-allowed;box-shadow:none;background:#2a3018;border-color:#3c4326;color:#7a8168}
.st-sendbtn--stop{background:#2a2118;border-color:#5a4632;color:#f0c8a8;box-shadow:none}
.st-attach-row{display:flex;flex-wrap:wrap;gap:9px;padding:2px 2px 0}
.st-attach{position:relative;display:flex;align-items:center}
.st-attach-img{position:relative;width:52px;height:52px;padding:0;border:1px solid var(--border);border-radius:9px;overflow:hidden;background:#0b0d07;cursor:pointer}
.st-attach-img:disabled{cursor:default}
.st-attach-img img{width:100%;height:100%;object-fit:cover;display:block}
.st-attach-ph{display:block;width:100%;height:100%;background:linear-gradient(135deg,#1a1e12,#12150c)}
.st-attach--ready .st-attach-img{border-color:#4a5236}
.st-attach-file{display:flex;align-items:center;gap:7px;height:52px;padding:0 12px;border:1px solid var(--border);border-radius:9px;background:#0f1109;max-width:190px}
.st-attach-fico{font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;color:var(--slop);background:rgba(188,210,59,.12);border-radius:4px;padding:2px 5px;flex:none}
.st-attach-fname{font-size:12px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-attach-spin{position:absolute;top:50%;left:50%;width:20px;height:20px;margin:-10px 0 0 -10px;border:2px solid rgba(188,210,59,.25);border-top-color:var(--slop);border-radius:50%;animation:st-spin .7s linear infinite}
.st-attach-badge{position:absolute;top:-6px;left:-6px;width:16px;height:16px;border-radius:50%;background:#f0512e;color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center}
.st-attach-x{position:absolute;top:-7px;right:-7px;width:18px;height:18px;border-radius:50%;background:#20241a;border:1px solid var(--border);color:var(--text);font-size:14px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.st-attach-x:hover{border-color:#f0512e;color:#f0876a}
@keyframes st-spin{to{transform:rotate(360deg)}}
.st-input{width:100%;resize:none;background:transparent;border:0;color:var(--text);font-family:inherit;font-size:15.5px;padding:4px 3px;line-height:1.5;min-height:66px;max-height:220px}
.st-input:focus{outline:none}
.st-input::placeholder{color:var(--text-dim)}
.st-preview{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;background:radial-gradient(700px 300px at 60% -10%,rgba(168,85,247,.07),transparent 60%),#101208}
.st-tools{display:flex;align-items:center;gap:10px;padding:11px 16px;border-bottom:1px solid var(--border);font-size:13px;color:var(--text-dim)}
.st-tools-l{display:flex;align-items:center;font-weight:600;color:var(--text)}
.st-tool{background:rgba(255,255,255,.03);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px;padding:6px 11px;cursor:pointer}
.st-tool:hover{border-color:#4a5236}
.st-tool:disabled{opacity:.4;cursor:not-allowed}
/* The preview just hosts the real GamePlayer (.play-area/.play-stage), so the cabinet,
   framing engine, and orientation/fullscreen/pop-out toggles are identical to the arcade. */
/* The frame is a transparent stage that fills the preview (fitContainer sizes the game to it, no
   80vh cap); the game's OWN cabinet (.play-stage keeps its inline box.w width + border/radius) hugs
   the iframe, so the frame is locked onto the game exactly — like the arcade's framing engine. */
.st-frame{flex:1;min-height:0;min-width:0;display:flex;padding:12px;overflow:hidden}
.st-frame .play-area{display:flex;flex:1 1 auto;min-height:0;min-width:0;align-items:center;justify-content:center}
.st-frame .play-stage{margin:0}
.st-streaming{flex:1;overflow:hidden;margin:0;padding:16px;background:#0b0d07;border:1px solid var(--border);border-radius:var(--radius-lg);color:#9fb46a;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-all}
.st-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--text-dim);background:#0a0b07;border:1px solid var(--border);border-radius:var(--radius-lg)}
.st-empty p{margin:0;font-size:15px;color:var(--text)}
.st-empty-sub{font-size:13px!important;color:var(--text-dim)!important}
.st-empty-orb{width:54px;height:54px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#7bd14a,#2f7d1f);box-shadow:0 0 30px -6px var(--st-glow);margin-bottom:10px;animation:st-float 3s ease-in-out infinite}
@keyframes st-float{50%{transform:translateY(-7px)}}
.st-savestate{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--text-dim);white-space:nowrap;background:none;border:0;padding:0 4px;font-family:inherit}
.st-savestate--link{cursor:pointer}
.st-savestate--link:hover strong{color:var(--slop)}
.st-savestate strong{color:var(--text);font-weight:600}
.st-savedot{width:7px;height:7px;border-radius:50%;background:var(--slop);box-shadow:0 0 7px -1px var(--st-glow);flex:none}
.st-savestate--saving .st-savedot{background:var(--cursed);box-shadow:0 0 7px -1px rgba(168,85,247,.7)}
.st-savestate--error{color:#f0a86a}
.st-savestate--error .st-savedot{background:#f0512e;box-shadow:none}
/* lifecycle badge — shared by the bar and the project cards */
.st-badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;padding:4px 9px;border-radius:999px;text-transform:uppercase;letter-spacing:.05em;border:1px solid;white-space:nowrap}
.st-badge::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor;box-shadow:0 0 7px -1px currentColor}
.st-badge--sm{font-size:10px;padding:3px 8px}
.st-badge--progress{color:#c3c8ad;border-color:#3c4230;background:rgba(255,255,255,.03)}
.st-badge--draft{color:#e8c15a;border-color:rgba(232,193,90,.42);background:rgba(232,193,90,.09)}
.st-badge--served{color:var(--slop);border-color:rgba(188,210,59,.45);background:rgba(188,210,59,.1)}
.st-badge--unlisted{color:#c9a4f7;border-color:rgba(168,85,247,.42);background:rgba(168,85,247,.09)}
.st-badge--removed{color:#f0876a;border-color:rgba(240,81,46,.42);background:rgba(240,81,46,.09)}
/* patch history (bottom of the chat column) */
.st-hist{border-top:1px solid var(--border);display:flex;flex-direction:column;min-height:0;flex:none}
.st-hist--auto{max-height:176px}
.st-hist-head{display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;color:var(--text-dim);font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:11px 18px;cursor:pointer}
.st-hist-head:hover{color:var(--text)}
.st-hist-chev{font-size:11px;width:11px;text-align:center}
.st-hist-count{background:rgba(255,255,255,.06);color:var(--text);border-radius:999px;font-size:11px;padding:1px 8px}
.st-hist-list{overflow-y:auto;padding:0 12px 12px;display:flex;flex-direction:column;gap:1px}
.st-hist-row{display:flex;align-items:baseline;gap:10px;padding:7px 9px;border-radius:8px;font-size:13px}
.st-hist-row:hover{background:rgba(255,255,255,.03)}
.st-hist-n{color:var(--slop);font-size:12px;flex:none;min-width:30px}
.st-hist-label{color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.st-hist-meta{color:var(--text-dim);font-size:12px;flex:none;white-space:nowrap}
.st-hist-restore{background:rgba(188,210,59,.1);border:1px solid rgba(188,210,59,.3);color:#dcecb0;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:6px;cursor:pointer;flex:none}
.st-hist-restore:hover{background:rgba(188,210,59,.2)}
.st-hist-restore:disabled{opacity:.4;cursor:not-allowed}
/* read-only code view */
.st-code-modal{width:760px;max-width:100%}
.st-code-head{display:flex;align-items:center;gap:12px;margin-bottom:12px}
.st-code-head h2{font-family:'Bricolage Grotesque',sans-serif;font-size:20px;margin:0}
.st-code-size{color:var(--text-dim);font-size:12px}
.st-code-body{max-height:58vh;overflow:auto;background:#0b0d07;border:1px solid var(--border);border-radius:10px;padding:14px;font-size:12px;line-height:1.5;color:#9fb46a;white-space:pre;margin:0}
.st-code-note{color:var(--text-dim);font-size:12px;line-height:1.5;margin:10px 0 0}
/* project cards (games hub) */
.st-card{position:relative;display:flex;flex-direction:column;background:#12150c;border:1px solid var(--border);border-radius:14px;overflow:hidden}
.st-card.is-current{border-color:var(--slop);box-shadow:0 0 0 1px var(--slop) inset}
.st-card-cover{position:relative;aspect-ratio:16/10;width:100%;background:#0b0d07;border:0;padding:0;cursor:pointer;overflow:hidden;display:block}
.st-card-cover img{width:100%;height:100%;object-fit:cover;display:block}
.st-card-cover--empty{display:flex;align-items:center;justify-content:center}
.st-card-orb{width:44px;height:44px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#7bd14a,#2f7d1f);box-shadow:0 0 26px -6px var(--st-glow);opacity:.5}
.st-card-badge{position:absolute;top:8px;left:8px;backdrop-filter:blur(3px)}
.st-card-body{padding:10px 12px 12px;display:flex;flex-direction:column;gap:6px}
.st-card-title{background:transparent;border:0;text-align:left;color:var(--text);font-size:14px;font-weight:600;cursor:pointer;padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-card-title:hover{color:var(--slop)}
.st-card-rename{background:#0f1109;border:1px solid var(--slop);border-radius:7px;color:var(--text);font-size:14px;font-weight:600;padding:5px 7px}
.st-card-rename:focus{outline:none}
.st-card-meta{color:var(--text-dim);font-size:11px}
.st-card-actions{display:flex;align-items:center;gap:9px;margin-top:2px}
.st-card-link{background:transparent;border:0;color:var(--text-dim);font-size:12px;cursor:pointer;text-decoration:none;padding:2px}
.st-card-link:hover{color:var(--text)}
.st-card-confirm{color:#f0a86a;font-size:12px}
.st-card-danger{background:rgba(240,81,46,.14);border:1px solid rgba(240,81,46,.4);color:#f6b7a6;font-size:12px;font-weight:600;padding:4px 11px;border-radius:7px;cursor:pointer}
.st-console{flex:none;border-top:1px solid var(--border);display:flex;flex-direction:column;background:#0c0e07}
.st-console:not(.is-collapsed){height:166px}
.st-console.is-collapsed .st-console-tabs{border-bottom:0}
.st-console-tabs{display:flex;align-items:center;gap:4px;padding:6px 12px;border-bottom:1px solid var(--border)}
.st-cchev{background:transparent;border:0;color:var(--text-dim);font-size:11px;cursor:pointer;padding:2px 7px;border-radius:6px}
.st-cchev:hover{color:var(--text);background:rgba(255,255,255,.05)}
.st-console-okmini{color:var(--text-dim);font-size:11px;margin-left:6px}
.st-ctab{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;border-radius:7px;color:var(--text-dim);font-size:12px;font-weight:600;padding:5px 10px;cursor:pointer}
.st-ctab:hover{color:var(--text)}
.st-ctab.is-on{background:rgba(255,255,255,.05);color:var(--text)}
.st-ctab-n{background:rgba(240,81,46,.2);color:#f6b7a6;font-size:10px;font-weight:700;border-radius:999px;padding:0 6px}
.st-cclear{background:transparent;border:1px solid var(--border);border-radius:7px;color:var(--text-dim);font-size:12px;padding:4px 10px;cursor:pointer}
.st-cclear:hover{color:var(--text);border-color:#4a5236}
.st-cclear:disabled{opacity:.4;cursor:not-allowed}
.st-fix{background:rgba(168,85,247,.14);border:1px solid rgba(168,85,247,.4);color:#e0c8ff;font-size:12px;font-weight:600;padding:5px 11px;border-radius:8px;cursor:pointer}
.st-fix:disabled{opacity:.4;cursor:not-allowed}
.st-console-body{flex:1;overflow-y:auto;padding:6px 12px 10px;font-size:12px;line-height:1.5;display:flex;flex-direction:column;gap:1px}
.st-console-ok{display:flex;align-items:center;gap:9px;color:var(--text-dim);padding:10px 4px;font-family:'JetBrains Mono',monospace;font-size:12px}
.st-console-ok-dot{width:8px;height:8px;border-radius:50%;background:var(--slop);box-shadow:0 0 8px -1px var(--st-glow);flex:none}
.st-logline{display:flex;gap:9px;padding:2px 4px;border-radius:5px;align-items:baseline}
.st-logline:hover{background:rgba(255,255,255,.03)}
.st-logtime{color:#5c6347;flex:none;font-size:11px}
.st-logtag{flex:none;font-size:10px;font-weight:700;letter-spacing:.03em;min-width:52px}
.st-logmsg{color:var(--text);word-break:break-word;white-space:pre-wrap;flex:1}
.st-logline--error .st-logtag{color:#f0512e}
.st-logline--error .st-logmsg{color:#f6b7a6}
.st-logline--warn .st-logtag{color:#e8c15a}
.st-logline--warn .st-logmsg{color:#ecd9a6}
.st-logline--info .st-logtag{color:#7fb0e8}
.st-logline--log .st-logtag{color:#7a8168}
.st-logline--studio .st-logtag{color:var(--slop)}
.st-logline--studio .st-logmsg{color:#c3c8ad}
.st-flash{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:#20241a;border:1px solid var(--slop);color:var(--text);font-size:14px;padding:11px 18px;border-radius:10px;box-shadow:0 10px 30px -10px rgba(0,0,0,.8);z-index:50}
.st-modal-wrap{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:60;padding:20px}
.st-modal{background:#1b1f13;border:1px solid var(--border);border-radius:16px;padding:22px 22px 18px;width:420px;max-width:100%;max-height:90vh;overflow-y:auto}
.st-modal h2{font-family:'Bricolage Grotesque',sans-serif;font-size:20px;margin:0 0 4px}
.st-modal-sub{color:var(--text-dim);font-size:13px;line-height:1.5;margin:0 0 16px}
.st-modal-sub--tip{margin:-8px 0 16px;padding:9px 11px;background:rgba(255,255,255,.03);border:1px solid var(--border);border-radius:9px;font-size:12px}
.st-field-label{display:block;font-size:12px;font-weight:600;color:var(--text-dim);margin:12px 0 5px;text-transform:uppercase;letter-spacing:.05em}
.st-select,.st-text{width:100%;background:#0f1109;border:1px solid var(--border);border-radius:9px;color:var(--text);font-size:14px;padding:10px 11px;font-family:inherit}
.st-select:focus,.st-text:focus{outline:none;border-color:var(--slop)}
.st-note{color:var(--text-dim);font-size:12px;line-height:1.45;margin:7px 0 0}
.st-detect{margin:9px 0 2px;font-size:13px;min-height:18px;line-height:1.4}
.st-detect__ok{color:var(--slop);font-weight:600}
.st-detect__busy{color:#c9a4f7}
.st-detect__warn{color:#f0a86a}
.st-detect__hint{color:var(--text-dim)}
.st-linkbtn{background:none;border:0;color:var(--slop);font-size:12px;font-weight:600;cursor:pointer;padding:0;margin-left:8px}
.st-linkbtn:hover{text-decoration:underline}
.st-linkbtn--block{display:inline-block;margin:8px 0 0}
.st-model-custom{margin-top:8px}
.st-detect__ok strong{color:var(--slop)}
.st-keyrow{display:flex;gap:8px}
.st-keyrow .st-text{flex:1;font-family:'JetBrains Mono',monospace;font-size:12px}
.st-keyget{display:inline-block;margin-top:8px;color:var(--slop);font-size:13px;text-decoration:none}
.st-keyget:hover{text-decoration:underline}
.st-modal-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
.st-ghost{background:transparent;border:1px solid var(--border);border-radius:9px;color:var(--text);font-size:14px;padding:9px 16px;cursor:pointer}
.st-save{background:linear-gradient(180deg,#cfe24e,#a9c531);border:1px solid #d6e85a;color:#11160a;font-weight:700;font-size:14px;padding:9px 18px;border-radius:9px;cursor:pointer}
@media (max-width:820px){.studio{position:static;height:auto;min-height:100vh;overflow:visible;flex-direction:column}.st-rail{width:auto!important;flex-direction:row;align-items:center;gap:2px;padding:6px;border-right:0;border-bottom:1px solid var(--border);overflow-x:auto}.st-rail-head{margin:0}.st-rail-brand,.st-rail-sec,.st-rail-recents,.st-rail-div,.st-navlabel,.st-navcount,.st-navkbd,.st-navsoon,.st-railuser-name{display:none!important}.st-navbtn{width:auto;justify-content:center;padding:0 11px}.st-rail .st-spacer{display:none}.st-main{min-height:0}.st-body{flex-direction:column;min-height:0}.st-chat{width:auto!important;border-right:none;border-bottom:1px solid var(--border)}.st-vhandle{display:none}.st-frame{min-height:56vh}.st-hub-inner{padding:20px}}
`

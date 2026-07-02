import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { fetchFeed, fetchMyInteractions } from '../lib/games'
import type { FeedGame, Game, MyInteractions, Profile, ProfileStats } from '../lib/types'
import { useAuth } from '../auth/AuthProvider'
import { GameCard } from '../components/GameCard'
import { CreatorGames } from '../components/CreatorGames'
import { FavoriteGames } from '../components/FavoriteGames'
import { formatPlaytime } from '../lib/format'
import {
  MAX_PINNED,
  emojiFor,
  fetchAchievements,
  fetchUserAchievements,
  fetchUserMetrics,
  haloTier,
  prestigeOf,
  setPinnedAchievement,
  syncAchievements,
} from '../lib/creators'
import { SloplingModal } from '../components/SloplingModal'
import {
  defaultFeatured,
  sloplingsForEarned,
  sloplingTier,
  unlockedSloplings,
} from '../lib/sloplings'
import { AchievementsModal } from '../components/AchievementsModal'
import { UnlockCelebration, type CelebrationItem } from '../components/UnlockCelebration'
import { reconcileSeen, reconcileSeenSloplings } from '../lib/celebrate'
import { Slopling } from '../components/Slopling'
import type { Achievement, UserAchievement, UserMetrics } from '../lib/types'
import {
  invalidateFeedSnapshots,
  isFeedSnapshotStale,
  pageKey,
  readFeedSnapshot,
  writeFeedSnapshot,
} from '../lib/feedCache'
import { NotFound } from './NotFound'

type TabKey = 'served' | 'favorites' | 'kitchen'

// Everything a profile view needs to repaint INSTANTLY on return, without re-running
// the heavy load() (and its owner-only achievement sync). Cached at module scope keyed
// by handle + viewer (pageKey) so a back-navigation restores in one frame; a stale entry
// still restores instantly then refreshes quietly. Celebrations are deliberately NOT
// cached — they fire once on the genuine first load, never on a cache-warm return.
type ProfileSnap = {
  viewerId: string | null
  profile: Profile
  stats: ProfileStats | null
  servedGames: FeedGame[]
  servedMine: MyInteractions
  achievements: Achievement[]
  userAchs: UserAchievement[]
  metrics: UserMetrics
  drafts: Game[]
  unlisted: Game[]
  removed: Game[]
  pendingEdits: Record<string, string>
}

// Tiny line icons for each stat — monochrome, same stroke style as the rest of the
// app's inline SVGs; they inherit the label's dim colour.
const si = (paths: ReactNode): ReactNode => (
  <svg
    viewBox="0 0 24 24"
    width="12"
    height="12"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {paths}
  </svg>
)
const STAT_ICON = {
  // creator: games you served → publish/serve-out
  served: si(
    <>
      <path d="M12 14V3" />
      <path d="M8 7l4-4 4 4" />
      <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
    </>,
  ),
  plays: si(<path d="M7 4v16l13-8z" />),
  played: si(
    <>
      <rect x="2" y="8" width="20" height="9" rx="4.5" />
      <path d="M7 12.5h2.5M8.25 11.25v2.5" />
      <circle cx="15.5" cy="11.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="18" cy="13.5" r="1" fill="currentColor" stroke="none" />
    </>,
  ),
  playtime: si(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4l3 2" />
    </>,
  ),
  votes: si(
    <>
      <path d="M12 19V5" />
      <path d="M6 11l6-6 6 6" />
    </>,
  ),
  curses: si(
    <>
      <path d="M12 3a7 7 0 0 0-7 7c0 2.2 1 4 2.5 5.2V17a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2v-1.8c1.5-1.2 2.5-3 2.5-5.2a7 7 0 0 0-7-7z" />
      <circle cx="9.3" cy="10.4" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="14.7" cy="10.4" r="1.4" fill="currentColor" stroke="none" />
    </>,
  ),
  comments: si(<path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />),
}

/** Format a stat value for display: durations as "Hh Mm", everything else plain. */
const fmtStat = (n: number, kind: 'count' | 'time'): string =>
  kind === 'time' ? formatPlaytime(n) : String(n)

export function ProfilePage({
  handle,
  onNeedLogin,
}: {
  handle: string
  onNeedLogin: () => void
}) {
  const { user, refreshProfile, signOut } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  // Module-cache key for THIS profile as seen by THIS viewer. A return-navigation reads
  // the snapshot synchronously here and seeds every piece of state below, so the first
  // paint IS the restored page — no loading tray, no re-bloom, no refetch.
  const cacheKey = pageKey('profile', handle, user?.id)
  const cachedSnap = readFeedSnapshot<ProfileSnap>(cacheKey)
  const cached =
    cachedSnap && cachedSnap.data.viewerId === (user?.id ?? null) ? cachedSnap : undefined
  const seed = cached?.data
  // True when this mount restored from cache (a return navigation). Used to skip the
  // first-load reveals — the count-up and the bloom-in fade — so a return repaints
  // instantly with final values instead of re-animating from scratch every time.
  const wasSeeded = useRef(seed != null).current
  const bloomClass = wasSeeded ? '' : ' bloom-in'

  const [profile, setProfile] = useState<Profile | null>(seed?.profile ?? null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'notfound'>(
    seed ? 'ready' : 'loading',
  )
  // Flips true once this visit's achievement/metric fetch has resolved. The flair
  // fixtures (trophy case + slopling pen) wait on it so they bloom in WITH the rest
  // of the loaded data, in document order — instead of the pen rendering instantly
  // at full opacity during the brief profile-but-no-data gap (the jarring flash).
  const [loaded, setLoaded] = useState(seed ? true : false)
  const [stats, setStats] = useState<ProfileStats | null>(seed?.stats ?? null)
  // The Served-slop grid is the page's main content, so its feed is fetched FIRST in
  // load() (before the heavier stats/achievement queries) and seeded down to
  // CreatorGames — keeping it homepage-fast instead of letting the metadata queries
  // steal DB time. null = still loading.
  const [servedGames, setServedGames] = useState<FeedGame[] | null>(seed?.servedGames ?? null)
  const [servedMine, setServedMine] = useState<MyInteractions>(
    seed?.servedMine ?? {
      votes: {},
      cursed: {},
      favorited: {},
    },
  )
  // Bumped after a stale-hit BACKGROUND refresh so the seeded CreatorGames remounts with
  // the fresh feed. CreatorGames copies initialGames into state only ONCE (it skips its
  // own fetch when seeded), so a prop update alone wouldn't reach the live grid — without
  // this the stats band would refresh while the grid below it stayed stale.
  const [servedTick, setServedTick] = useState(0)
  // Refs to the tab buttons, for roving-tabindex arrow-key navigation (WAI-ARIA tabs).
  const tabBtnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [drafts, setDrafts] = useState<Game[]>(seed?.drafts ?? [])
  const [unlisted, setUnlisted] = useState<Game[]>(seed?.unlisted ?? [])
  const [removed, setRemoved] = useState<Game[]>(seed?.removed ?? [])
  // Parent game id → open-revision slug, for the "unserved edits" badge on served cards.
  const [pendingEdits, setPendingEdits] = useState<Record<string, string>>(seed?.pendingEdits ?? {})
  const [achievements, setAchievements] = useState<Achievement[]>(seed?.achievements ?? [])
  const [userAchs, setUserAchs] = useState<UserAchievement[]>(seed?.userAchs ?? [])
  const [metrics, setMetrics] = useState<UserMetrics>(seed?.metrics ?? {})
  const [showAchModal, setShowAchModal] = useState(false)
  const [showSloplingModal, setShowSloplingModal] = useState(false)
  // Which slopling the pen popup opens on (null = the grid). Mirrors achFocus.
  const [sloplingFocus, setSloplingFocus] = useState<string | null>(null)
  // The featured slopling shown in the pen (the "pin" analog, single-select). Empty =
  // no explicit pick, so the pen shows the best (rarest) unlocked slopling. Not
  // persisted yet — resets each visit.
  const [featuredCode, setFeaturedCode] = useState<string>('')
  // Freshly-unlocked sloplings + earned trophies to celebrate, SLOPLINGS FIRST (own
  // profile only); cleared on dismiss.
  const [celebrating, setCelebrating] = useState<CelebrationItem[]>([])
  // Which achievement to open the modal directly on (a clicked trophy); null =
  // open the full list.
  const [achFocus, setAchFocus] = useState<string | null>(null)
  const [pinBusy, setPinBusy] = useState<string | null>(null)
  const [pinError, setPinError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  // Tabs the viewer has activated this visit. Once visited, a tab's panel stays
  // MOUNTED (just hidden) so its sort/expand/scroll survive a switch and it never
  // re-fetches — while unvisited panels stay lazy. Mirrors the Home feed toggle.
  const [visited, setVisited] = useState<Set<TabKey>>(new Set())

  const isOwn = user !== null && profile !== null && user.id === profile.id

  // The active game-section tab (own profile gets the private kitchen). Lives in the
  // URL (?tab=) so a favorites shelf is linkable; 'served' is the bare default, and a
  // visitor forcing ?tab=kitchen falls back to served. Derived above the early returns
  // so the keep-mounted effect can track it.
  const showKitchen = isOwn
  const tabParam = searchParams.get('tab')
  const activeTab: TabKey =
    tabParam === 'favorites'
      ? 'favorites'
      : tabParam === 'kitchen' && showKitchen
        ? 'kitchen'
        : 'served'

  useEffect(() => {
    setVisited((v) => (v.has(activeTab) ? v : new Set(v).add(activeTab)))
  }, [activeTab])

  const load = useCallback(async (opts?: { background?: boolean }) => {
    // `background` = a quiet refresh of a stale-but-displayed cached view: keep the
    // current page on screen (no loading tray, no blanking) and skip the owner-only
    // achievement sync + celebration (those belong to a genuine first load, not a
    // re-paint). A miss/foreground load does the full thing.
    const background = opts?.background ?? false
    if (!supabase) {
      setStatus('notfound')
      return
    }
    if (!background) {
      setStatus('loading')
      setLoaded(false)
      setServedGames(null)
    }
    const { data: prof } = await supabase
      .from('profiles')
      .select('*')
      .eq('username', handle)
      .maybeSingle()

    if (!prof) {
      setStatus('notfound')
      return
    }
    // Render the body the instant we have the profile — the header blooms now; the
    // stats + flair fill in when their data lands (gated on `stats`/`loaded` so they
    // don't flash empty).
    setProfile(prof as Profile)
    setStatus('ready')

    const owner = user !== null && user.id === prof.id

    // FEED FIRST: the Served-slop grid is the main content. Fetch it before any of the
    // profile metadata so it runs UNCONTENDED — on heavy profiles the stats + the heavy
    // sync_achievements write would otherwise steal DB time and drag the grid out to
    // ~1s+. Seed it the instant it lands (the grid shows a loading tray until then).
    const feed = await fetchFeed('new', 'all', 'all', prof.id)
    setServedGames(feed)
    const mine = await fetchMyInteractions(feed.map((g) => g.id), user?.id ?? null)
    setServedMine(mine)
    // A background (stale) refresh replaces a grid that's already mounted from the seed —
    // bump the remount tick so CreatorGames re-seeds with the fresh feed in place.
    if (background) setServedTick((t) => t + 1)

    // Display data — fetched in parallel with the served-slop feed that CreatorGames
    // just kicked off on mount. We deliberately do NOT run the heavy sync_achievements
    // RPC first: that write ties up the DB and slows the feed query (the main content).
    // Show current numbers now; award + refresh just below. `earnedPre` is the pre-sync
    // snapshot the celebration diff needs.
    const [statsRes, achList, earnedPre, mets] = await Promise.all([
      supabase.rpc('get_profile_stats', { profile_id: prof.id }),
      fetchAchievements(),
      fetchUserAchievements(prof.id),
      fetchUserMetrics(prof.id),
    ])
    const statsVal = (statsRes.data as ProfileStats | null) ?? null
    setStats(statsVal)
    setAchievements(achList)
    setUserAchs(earnedPre)
    setMetrics(mets)
    // Flair data is in — release the gate so the trophy case + slopling pen mount and
    // bloom in alongside the stats band.
    setLoaded(true)

    // Drafts + unpublished are owner-only (RLS hides them from others anyway). They only
    // feed the (non-default) kitchen tab + the pending-edit badges. Captured into locals
    // too so the cache write below stores the exact loaded view.
    let draftsVal: Game[] = []
    let unlistedVal: Game[] = []
    let removedVal: Game[] = []
    let pendingVal: Record<string, string> = {}
    let earned = earnedPre
    if (owner) {
      // Award any newly-earned achievements — OWNER-ONLY, and skipped on a background
      // refresh. sync_achievements internally recomputes the whole creators leaderboard
      // (3×) AND writes, so running it for every visitor of every profile was the single
      // biggest source of the page's server cost. A user earns trophies from their own
      // activity and sees them (with the celebration) on their OWN profile, so syncing
      // only on a self-visit is both far cheaper and more correct. Re-read the case
      // afterward so a trophy earned this very visit still shows.
      if (!background) {
        await syncAchievements(prof.id)
        earned = await fetchUserAchievements(prof.id)
        setUserAchs(earned)
      }

      const { data: priv } = await supabase
        .from('games')
        .select('*')
        .eq('creator_id', prof.id)
        .in('status', ['draft', 'unpublished', 'removed'])
        .order('created_at', { ascending: false })
      const rows = (priv as Game[] | null) ?? []
      // Working copies (revisions of a live game) are pending edits, not real
      // drafts — keep them out of the Drafts list.
      draftsVal = rows.filter((g) => g.status === 'draft' && !g.revises)
      unlistedVal = rows.filter((g) => g.status === 'unpublished')
      removedVal = rows.filter((g) => g.status === 'removed')
      // Working copies (status='draft' with revises set) are pending edits to a live
      // game — surface them as a badge on the served card, keyed by the parent's id.
      pendingVal = Object.fromEntries(
        rows
          .filter((g) => g.status === 'draft' && g.revises)
          .map((g) => [g.revises as string, g.slug]),
      )
      setDrafts(draftsVal)
      setUnlisted(unlistedVal)
      setRemoved(removedVal)
      setPendingEdits(pendingVal)

      // Celebrate trophies — ONLY on a genuine (foreground) load. A background refresh
      // must never re-run the irreversible celebration ledger (it would seed/advance the
      // ledger and could swallow a real celebration), and there's nothing new to
      // celebrate on a re-paint anyway.
      if (!background) {
        // Pre-sync snapshot for the celebration diff — what was earned before this
        // visit's sync, so a trophy granted just now still counts as "just granted".
        const beforeEarned = earnedPre
        const byAchId = new Map(achList.map((a) => [a.id, a]))
        const earnedAchs = earned
          .map((e) => byAchId.get(e.achievement_id))
          .filter((a): a is Achievement => Boolean(a))
        const beforeIds = new Set(beforeEarned.map((e) => e.achievement_id))
        const justGranted = earnedAchs.filter((a) => !beforeIds.has(a.id)).map((a) => a.code)
        const fresh = new Set(reconcileSeen(prof.id, earnedAchs.map((a) => a.code), justGranted))
        const freshAchs = earnedAchs
          .filter((a) => fresh.has(a.code))
          .sort((a, b) => prestigeOf(a) - prestigeOf(b))

        // Sloplings unlock by earned-achievement count (1st at 5; see sloplings.ts). A
        // slopling whose threshold THIS visit's count just crossed celebrates too — and
        // is shown BEFORE the trophies. Its own ledger dedupes it independently; house
        // (unlockAt 0) is the free starter and never celebrates.
        const beforeCount = beforeEarned.length
        const afterCount = earned.length
        const unlockedSlops = sloplingsForEarned(afterCount).filter(
          (s) => s.unlocked && s.unlockAt > 0,
        )
        const slopJustGranted = unlockedSlops
          .filter((s) => s.unlockAt > beforeCount && s.unlockAt <= afterCount)
          .map((s) => s.code)
        const freshSlop = new Set(
          reconcileSeenSloplings(prof.id, unlockedSlops.map((s) => s.code), slopJustGranted),
        )
        const freshSloplings = unlockedSlops
          .filter((s) => freshSlop.has(s.code))
          .sort((a, b) => sloplingTier(a) - sloplingTier(b))

        // Sloplings first, then trophies — one stepper, "Next →" walks slopling → trophy.
        setCelebrating([
          ...freshSloplings.map((s) => ({ kind: 'slopling' as const, slopling: s })),
          ...freshAchs.map((a) => ({ kind: 'achievement' as const, achievement: a })),
        ])
      }
    } else {
      setDrafts([])
      setUnlisted([])
      setRemoved([])
      setPendingEdits({})
      setCelebrating([])
    }

    // Cache the freshly-loaded view so a return navigation repaints it instantly (the
    // seed at the top of the component reads this). Keyed by handle + viewer; the
    // one-shot celebration is intentionally excluded.
    writeFeedSnapshot<ProfileSnap>(cacheKey, {
      data: {
        viewerId: user?.id ?? null,
        profile: prof as Profile,
        stats: statsVal,
        servedGames: feed,
        servedMine: mine,
        achievements: achList,
        userAchs: earned,
        metrics: mets,
        drafts: draftsVal,
        unlisted: unlistedVal,
        removed: removedVal,
        pendingEdits: pendingVal,
      },
      scrollY: 0,
      savedAt: Date.now(),
    })
  }, [handle, user, cacheKey])

  // Drive the load ONCE per (handle, viewer), respecting the cache:
  //  - fresh cache hit  → state was already seeded from the snapshot at render; do
  //    NOTHING (no refetch, no sync). `handledKey` starts at the key so the effect
  //    short-circuits. This is the instant-return path.
  //  - stale cache hit  → seeded view stays on screen; quietly refresh in the
  //    background (no loading tray, no celebration).
  //  - miss             → full foreground load().
  // The ref also absorbs React StrictMode's double-invoke (the second run sees the key
  // already handled and bails) — important because load()'s foreground path writes the
  // irreversible celebration ledger and must run exactly once.
  const handledKey = useRef<string | null>(cached && !isFeedSnapshotStale(cached) ? cacheKey : null)
  useEffect(() => {
    if (handledKey.current === cacheKey) return
    handledKey.current = cacheKey
    if (cached) void load({ background: true }) // seeded but stale → quiet refresh
    else void load() // miss → full load
    // `cached` is read once at mount; it only changes when cacheKey does (new handle/viewer).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, cacheKey])

  useEffect(() => {
    document.title = `@${handle} — GAMESLOP`
    return () => {
      document.title = 'GAMESLOP — fresh slop, served daily'
    }
  }, [handle])

  // Stats card load-in: each cell fades in sequentially, but every number counts
  // up from 0 and LANDS ON ITS FINAL VALUE AT THE SAME MOMENT (later cells count
  // faster), with a hard ease-out (expo) so each races up then settles. Reads the
  // targets from the rendered cells' data-raw/data-kind, so it's decoupled from the
  // stat arrays. Reduced-motion shows finals immediately. useLayoutEffect zeroes
  // them before paint, so there's no flash of the final value.
  const statsBandRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const band = statsBandRef.current
    if (!band) return
    // Restored from cache (a return navigation) → the numbers are already final; don't
    // race them up from 0 again. Show them as-rendered.
    if (wasSeeded) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const values = Array.from(
      band.querySelectorAll<HTMLElement>('.stat-cell__value[data-raw]'),
    )
    if (values.length === 0) return
    const STAGGER = 70
    const MIN_COUNT = 650
    const END = (values.length - 1) * STAGGER + MIN_COUNT // shared finish time (ms)
    const timers: number[] = []
    const rafs: number[] = []
    values.forEach((el, i) => {
      const cell = el.closest<HTMLElement>('.stat-cell')
      const raw = Number(el.dataset.raw || 0)
      const kind: 'count' | 'time' = el.dataset.kind === 'time' ? 'time' : 'count'
      const delay = i * STAGGER
      const dur = END - delay
      if (cell) {
        cell.style.opacity = '0'
        cell.style.transform = 'translateY(7px)'
      }
      el.textContent = fmtStat(0, kind)
      timers.push(
        window.setTimeout(() => {
          if (cell) {
            cell.style.opacity = '1'
            cell.style.transform = ''
          }
          const t0 = performance.now()
          const step = (now: number) => {
            const p = Math.min(1, (now - t0) / dur)
            const e = p >= 1 ? 1 : 1 - Math.pow(2, -10 * p) // ease-out expo
            el.textContent = fmtStat(Math.round(raw * e), kind)
            if (p < 1) rafs.push(requestAnimationFrame(step))
            else el.textContent = fmtStat(raw, kind)
          }
          rafs.push(requestAnimationFrame(step))
        }, delay),
      )
    })
    return () => {
      timers.forEach((t) => clearTimeout(t))
      rafs.forEach((r) => cancelAnimationFrame(r))
    }
  }, [stats])

  if (status === 'notfound') return <NotFound />
  if (status === 'loading' || !profile) {
    return (
      <div className="empty-state mono">
        <div className="empty-state__tray">
          <Slopling pose="loading" size={72} label="Loading" />
        </div>
        loading tray…
      </div>
    )
  }

  const num = (k: string) => Number(metrics[k] ?? 0)

  // PLAYER stats — this user's own activity. Counts come from the achievement
  // metrics the profile already fetches; "Time played" (their own playtime) is
  // summed server-side in get_profile_stats — distinct from the creator
  // "Playtime" (time others spent on their games).
  const pGames = num('p_games_played')
  const pPlays = stats?.player_plays ?? 0
  const pTime = stats?.player_playtime_seconds ?? 0
  const pVotes = num('p_votes_cast')
  const pCurses = num('p_cursed_given')
  const pComments = num('p_comments_made')
  const hasPlayed =
    pGames > 0 || pPlays > 0 || pTime > 0 || pVotes > 0 || pCurses > 0 || pComments > 0

  // CREATOR + PLAYER as two scoreboards aligned COLUMN-FOR-COLUMN, so each player
  // stat sits directly under its creator counterpart (Served↔Played, Plays↔Plays,
  // Playtime↔Playtime, Upvotes↔Votes, Curses↔Cursed). Short labels; the row tag
  // disambiguates (Creator "Upvotes" = upvotes received on your games, Player
  // "Votes" = ballots you cast; Creator "Plays" = plays received, Player = plays you did).
  const creatorStats: { label: string; raw: number; kind: 'count' | 'time'; tip: string; icon: ReactNode }[] = [
    { label: 'Served', raw: stats?.games_posted ?? 0, kind: 'count', tip: 'Games you’ve served', icon: STAT_ICON.served },
    { label: 'Plays', raw: stats?.total_plays ?? 0, kind: 'count', tip: 'Total plays your games got', icon: STAT_ICON.plays },
    { label: 'Playtime', raw: stats?.total_playtime_seconds ?? 0, kind: 'time', tip: 'Time others spent in your games', icon: STAT_ICON.playtime },
    { label: 'Upvotes', raw: stats?.total_votes ?? 0, kind: 'count', tip: 'Upvotes your games earned', icon: STAT_ICON.votes },
    { label: 'Curses', raw: stats?.cursed_reacts ?? 0, kind: 'count', tip: 'Curses your games got', icon: STAT_ICON.curses },
    { label: 'Comments', raw: stats?.total_comments ?? 0, kind: 'count', tip: 'Comments on your games', icon: STAT_ICON.comments },
  ]
  const hasServed = (stats?.games_posted ?? 0) > 0
  const playerStats: { label: string; raw: number; kind: 'count' | 'time'; tip: string; icon: ReactNode }[] = [
    { label: 'Played', raw: pGames, kind: 'count', tip: 'Different games you’ve played', icon: STAT_ICON.played },
    { label: 'Plays', raw: pPlays, kind: 'count', tip: 'Times you’ve played, total', icon: STAT_ICON.plays },
    { label: 'Playtime', raw: pTime, kind: 'time', tip: 'Time you’ve spent playing', icon: STAT_ICON.playtime },
    { label: 'Votes', raw: pVotes, kind: 'count', tip: 'Votes you’ve cast, up or down', icon: STAT_ICON.votes },
    { label: 'Cursed', raw: pCurses, kind: 'count', tip: 'Games you’ve cursed', icon: STAT_ICON.curses },
    { label: 'Comments', raw: pComments, kind: 'count', tip: 'Comments you’ve written', icon: STAT_ICON.comments },
  ]

  // Earned trophies keyed by id (for the modal) and the case display order.
  const earnedById = new Map(userAchs.map((u) => [u.achievement_id, u]))
  const pinnedCount = userAchs.filter((u) => u.pinned).length
  const byId = new Map(achievements.map((a) => [a.id, a]))

  // Slopling pen: unlock state is DERIVED from the earned-achievement count (1st
  // slopling at 5; see sloplings.ts). The pen shows the user's featured pick (if it's
  // unlocked), else their best — rarest — unlocked slopling.
  const sloplingCatalog = sloplingsForEarned(userAchs.length)
  const sloplingUnlocked = unlockedSloplings(sloplingCatalog).length
  const featuredSlopling =
    sloplingCatalog.find((s) => s.code === featuredCode && s.unlocked) ??
    defaultFeatured(sloplingCatalog)
  const featuredTier = sloplingTier(featuredSlopling)

  // Trophy case: the creator's pinned picks, else auto-fill the rarest earned.
  const earnedAchs = userAchs
    .map((u) => ({ u, ach: byId.get(u.achievement_id) }))
    .filter((x): x is { u: UserAchievement; ach: Achievement } => Boolean(x.ach))
  const pinnedCase = earnedAchs.filter((x) => x.u.pinned)
  const caseTrophies = (pinnedCase.length > 0 ? pinnedCase : earnedAchs)
    .slice()
    .sort((a, b) => prestigeOf(b.ach) - prestigeOf(a.ach))
    .slice(0, MAX_PINNED)

  // "In the kitchen" = everything of yours that isn't in the public feed, grouped
  // by state (Drafts + Unlisted) so the two never interleave. Removed is a quiet
  // disclosure below — a moderation outcome, not a state you chose. Each list is
  // already newest-first from the fetch.
  const backOfHouseCount = drafts.length + unlisted.length

  // --- Game sections as TABS -------------------------------------------------
  // One section visible at a time (kills the three-feeds-deep scroll). activeTab /
  // showKitchen are derived above (near the keep-mounted effect).
  const tabDefs: { key: TabKey; label: string; count: number; locked?: boolean }[] = [
    // Cap at 100 to match the list (the feed/loved RPCs return at most 100), so the
    // badge never disagrees with "See all N". The true totals still show in the stats.
    { key: 'served', label: 'Served slop', count: Math.min(stats?.games_posted ?? 0, 100) },
    { key: 'favorites', label: 'Favorites', count: stats?.favorites_count ?? 0 },
  ]
  if (showKitchen)
    tabDefs.push({ key: 'kitchen', label: 'In the kitchen', count: backOfHouseCount, locked: true })

  const selectTab = (t: TabKey) => {
    // Preserve any other query params; clear ?tab for the bare 'served' default.
    const next = new URLSearchParams(searchParams)
    if (t === 'served') next.delete('tab')
    else next.set('tab', t)
    setSearchParams(next, { replace: true })
  }

  // WAI-ARIA tabs with MANUAL activation: arrows/Home/End move FOCUS only (so
  // arrowing past a lazy panel doesn't mount + fetch it); Enter/Space/click
  // activate via the button's native onClick.
  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next = idx
    if (e.key === 'ArrowRight') next = (idx + 1) % tabDefs.length
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabDefs.length) % tabDefs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabDefs.length - 1
    else return
    e.preventDefault()
    tabBtnRefs.current[next]?.focus()
  }

  const togglePin = async (code: string, next: boolean) => {
    setPinError(null)
    setPinBusy(code)
    const ach = achievements.find((a) => a.code === code)
    if (!ach) return
    // Optimistic flip; revert if the server rejects it.
    setUserAchs((prev) =>
      prev.map((u) => (u.achievement_id === ach.id ? { ...u, pinned: next } : u)),
    )
    try {
      await setPinnedAchievement(code, next)
    } catch (e) {
      setUserAchs((prev) =>
        prev.map((u) => (u.achievement_id === ach.id ? { ...u, pinned: !next } : u)),
      )
      const msg = e instanceof Error ? e.message : String(e)
      setPinError(msg.includes('pin_limit') ? `Case is full (${MAX_PINNED} max).` : 'Could not save.')
    } finally {
      setPinBusy(null)
    }
  }

  return (
    <div className="profile">
      {editing && isOwn ? (
        <ProfileEditForm
          profile={profile}
          onCancel={() => setEditing(false)}
          onSaved={async (updated) => {
            setEditing(false)
            // The profile row just changed; drop cached snapshots so a return doesn't
            // restore the pre-edit name/bio. (Coarse clear, like serve/auth — fine.)
            invalidateFeedSnapshots()
            await refreshProfile()
            if (updated.username !== handle) {
              navigate(`/@${updated.username}`, { replace: true })
            } else {
              setProfile(updated)
            }
          }}
        />
      ) : (
        <div className={`profile-header${bloomClass}`}>
          {profile.avatar_url ? (
            <img
              className="profile-header__avatar"
              src={profile.avatar_url}
              alt=""
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="profile-header__avatar profile-header__avatar--fallback">
              {profile.username.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="profile-header__id">
            <h1>{profile.display_name || profile.username}</h1>
            <div className="profile-header__handle">@{profile.username}</div>
            {profile.bio && <p className="profile-header__bio">{profile.bio}</p>}
          </div>
          {isOwn && (
            <div className="profile-header__actions">
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                Edit profile
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--danger-text"
                onClick={() => {
                  void signOut().then(() => navigate('/'))
                }}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      )}

      {/* Stats band — the creator's public proof (hero numbers) + a quiet player
          one-liner. Full-width; the flair row sits below. Gated on stats!==null so
          it doesn't flash while loading. */}
      {stats !== null && (
        <div className={`stats-band${bloomClass}`} ref={statsBandRef}>
          <div className="stats-row2">
            <span className="stats-row2__tag">Creator</span>
            {hasServed ? (
              <div className="stats-cells">
                {creatorStats.map((s) => (
                  <div
                    className="stat-cell"
                    key={s.label}
                    tabIndex={0}
                    aria-label={`${fmtStat(s.raw, s.kind)} ${s.label}. ${s.tip}.`}
                  >
                    <span className="stat-cell__value" data-raw={s.raw} data-kind={s.kind}>
                      {fmtStat(s.raw, s.kind)}
                    </span>
                    <span className="stat-cell__win">
                      <span className="stat-cell__drum">
                        <span className="stat-cell__label">
                          {s.icon}
                          <span>{s.label}</span>
                        </span>
                        <span className="stat-cell__desc" aria-hidden="true">
                          <span>{s.tip}</span>
                        </span>
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            ) : isOwn ? (
              <p className="stats-row2__empty">
                No slop served yet.{' '}
                <button type="button" className="linklike" onClick={() => navigate('/submit')}>
                  Serve your first →
                </button>
              </p>
            ) : (
              <p className="stats-row2__empty">@{handle} hasn’t served any slop yet.</p>
            )}
          </div>

          <div className="stats-row2">
            <span className="stats-row2__tag">Player</span>
            {hasPlayed ? (
              <div className="stats-cells">
                {playerStats.map((s) => (
                  <div
                    className="stat-cell"
                    key={s.label}
                    tabIndex={0}
                    aria-label={`${fmtStat(s.raw, s.kind)} ${s.label}. ${s.tip}.`}
                  >
                    <span className="stat-cell__value" data-raw={s.raw} data-kind={s.kind}>
                      {fmtStat(s.raw, s.kind)}
                    </span>
                    <span className="stat-cell__win">
                      <span className="stat-cell__drum">
                        <span className="stat-cell__label">
                          {s.icon}
                          <span>{s.label}</span>
                        </span>
                        <span className="stat-cell__desc" aria-hidden="true">
                          <span>{s.tip}</span>
                        </span>
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            ) : isOwn ? (
              <p className="stats-row2__empty">
                No slop tasted yet.{' '}
                <button type="button" className="linklike" onClick={() => navigate('/')}>
                  Go play →
                </button>
              </p>
            ) : (
              <p className="stats-row2__empty">@{handle} hasn’t played any slop yet.</p>
            )}
          </div>
        </div>
      )}

      {/* Flair row — the two showcase fixtures side by side: the trophy cabinet
          (shown when this profile has achievements) and the slopling pen (always
          shown — it's public on every profile), kept equal-height so the big
          slopling balances the cabinet. */}
      <div className="profile-flair">
        {achievements.length > 0 && (
          <section className={`trophy-case${bloomClass}`}>
            <button
              type="button"
              className="trophy-case__plaque"
              onClick={() => {
                setAchFocus(null)
                setShowAchModal(true)
              }}
              aria-haspopup="dialog"
            >
              <span className="trophy-case__title">🏆 Trophy Case</span>
              <span className="mono-count">
                {userAchs.length}/{achievements.length} unlocked · view all →
              </span>
            </button>

            <div className="trophy-case__interior">
              <div className="trophy-case__glass" aria-hidden="true" />
              {caseTrophies.length > 0 ? (
                <>
                  <div className="trophy-shelf">
                    {caseTrophies.map(({ ach, u }) => (
                      <button
                        key={ach.id}
                        type="button"
                        className={`trophy trophy--t${haloTier(ach)}`}
                        onClick={() => {
                          setAchFocus(ach.code)
                          setShowAchModal(true)
                        }}
                        title={ach.description ?? ''}
                      >
                        {u.pinned && <span className="trophy__pin" aria-hidden="true">📌</span>}
                        <span className="trophy__medalwrap">
                          <span className="trophy__halo" aria-hidden="true" />
                          <span className="trophy__medal">{emojiFor(ach.code)}</span>
                        </span>
                        <span className="trophy__name">{ach.name}</span>
                      </button>
                    ))}
                  </div>
                  <div className="trophy-case__ledge" aria-hidden="true" />
                </>
              ) : (
                <p className="trophy-case__empty mono">
                  {isOwn
                    ? 'No trophies yet — serve some slop to start your collection.'
                    : 'No trophies yet.'}
                </p>
              )}
            </div>
          </section>
        )}

        {/* The slopling pen is public — shown on every profile. For visitors the
            inspect popup is read-only (it hides the owner-only "feature" pick).
            Gated on `loaded` + bloom-in so it fades in with the trophy case in
            document order, rather than flashing in instantly before its data. */}
        {loaded && (
        <section className={`slopling-pen${bloomClass}`}>
          <button
            type="button"
            className="slopling-pen__plaque"
            onClick={() => {
              setSloplingFocus(null)
              setShowSloplingModal(true)
            }}
            aria-haspopup="dialog"
          >
            <span className="slopling-pen__title">Slopling</span>
            <span className="mono-count">{sloplingUnlocked} unlocked · view all →</span>
          </button>

          <div className="slopling-pen__interior">
            <div className="slopling-pen__glass" aria-hidden="true" />
            <button
              type="button"
              className={`slopling-pen__art slop-t${featuredTier}`}
              onClick={() => {
                setSloplingFocus(featuredSlopling.code)
                setShowSloplingModal(true)
              }}
              aria-label="Inspect slopling"
              aria-haspopup="dialog"
            >
              <span className="slopling-pen__halo" aria-hidden="true" />
              <Slopling pose={featuredSlopling.spriteKey ?? 'idle'} size={150} />
            </button>
            <div className="slopling-pen__ledge" aria-hidden="true" />
          </div>
        </section>
        )}
      </div>

      {showAchModal && (
        <AchievementsModal
          achievements={achievements}
          metrics={metrics}
          earnedById={earnedById}
          handle={profile.username}
          isOwn={isOwn}
          pinnedCount={pinnedCount}
          pinBusy={pinBusy}
          pinError={pinError}
          onTogglePin={(code, next) => void togglePin(code, next)}
          onClose={() => setShowAchModal(false)}
          focusCode={achFocus ?? undefined}
        />
      )}

      {celebrating.length > 0 && (
        <UnlockCelebration items={celebrating} onClose={() => setCelebrating([])} />
      )}

      {showSloplingModal && (
        <SloplingModal
          catalog={sloplingCatalog}
          featuredCode={featuredSlopling.code}
          isOwn={isOwn}
          onFeature={(code) => setFeaturedCode(code)}
          onClose={() => setShowSloplingModal(false)}
          focusCode={sloplingFocus ?? undefined}
        />
      )}

      <div className="profile-tabs" role="tablist" aria-label="Profile sections">
        {tabDefs.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              tabBtnRefs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`ptab-${t.key}`}
            aria-selected={activeTab === t.key}
            aria-controls={`ppanel-${t.key}`}
            aria-label={t.locked ? `${t.label}, private, ${t.count}` : undefined}
            tabIndex={activeTab === t.key ? 0 : -1}
            className={`profile-tab${activeTab === t.key ? ' is-active' : ''}`}
            onClick={() => selectTab(t.key)}
            onKeyDown={(e) => onTabKeyDown(e, i)}
          >
            <span className="profile-tab__label">{t.label}</span>
            {t.locked && (
              <span className="profile-tab__lock" title="Only you can see this" aria-hidden="true">
                🔒
              </span>
            )}
            <span className="mono-count">{t.count}</span>
          </button>
        ))}
      </div>

      {tabDefs.map((t) => {
        const isActive = activeTab === t.key
        // Mount when active OR previously visited (kept mounted, just hidden, so state
        // + scroll survive and it never re-fetches); unvisited panels stay lazy. Every
        // panel keeps a stable id so each tab's aria-controls always resolves.
        const mounted = isActive || visited.has(t.key)
        return (
          <div
            key={t.key}
            className="profile-tabpanel"
            role="tabpanel"
            id={`ppanel-${t.key}`}
            aria-labelledby={`ptab-${t.key}`}
            hidden={!isActive}
          >
            {mounted && (
              <>
                {/* Restores the heading outline the visible <h2> used to provide. */}
                <h2 className="sr-only">{t.label}</h2>

                {t.key === 'served' &&
                  (servedGames === null ? (
                    // Feed still in flight — mirror CreatorGames' own loading tray so the
                    // grid area is visibly working from the instant you land.
                    <section className="profile-games profile-games--embedded">
                      <div className="empty-state mono">loading…</div>
                    </section>
                  ) : (
                    <CreatorGames
                      key={`served-${servedTick}`}
                      embedded
                      creatorId={profile.id}
                      userId={user?.id ?? null}
                      handle={profile.username}
                      isOwn={isOwn}
                      onNeedLogin={onNeedLogin}
                      pendingEdits={pendingEdits}
                      initialGames={servedGames}
                      initialMine={servedMine}
                    />
                  ))}

                {t.key === 'favorites' && (
                  <FavoriteGames
                    embedded
                    profileId={profile.id}
                    viewerId={user?.id ?? null}
                    handle={profile.username}
                    isOwn={isOwn}
                    onNeedLogin={onNeedLogin}
                  />
                )}

                {t.key === 'kitchen' && (
                  <section className="profile-games profile-games--embedded">
                    {drafts.length > 0 && (
                      <div className="boh-group">
                        <h3 className="boh-group__label">
                          Drafts <span className="mono-count">({drafts.length})</span>
                        </h3>
                        <p className="boh-group__desc">
                          Not served yet — no plays, votes, or comments are counted. Anyone with the
                          link can still play and test them.
                        </p>
                        <div className="games-grid bloom-seq">
                          {drafts.map((g) => (
                            <GameCard key={g.id} game={g} />
                          ))}
                        </div>
                      </div>
                    )}

                    {unlisted.length > 0 && (
                      <div className="boh-group">
                        <h3 className="boh-group__label">
                          Unlisted <span className="mono-count">({unlisted.length})</span>
                        </h3>
                        <p className="boh-group__desc">
                          Served, then hidden from the feeds. Still fully playable and counts on the
                          game's own page — but stays out of feeds, leaderboards, and your stat
                          totals.
                        </p>
                        <div className="games-grid bloom-seq">
                          {unlisted.map((g) => (
                            <GameCard key={g.id} game={g} pendingEditSlug={pendingEdits[g.id]} />
                          ))}
                        </div>
                      </div>
                    )}

                    {removed.length > 0 && (
                      <details className="removed-disclosure">
                        <summary className="mono">{removed.length} removed by a moderator</summary>
                        <p className="section-desc">
                          Taken down by a moderator — only you and admins can still see these. Open
                          one to delete it.
                        </p>
                        <div className="games-grid bloom-seq">
                          {removed.map((g) => (
                            <GameCard key={g.id} game={g} />
                          ))}
                        </div>
                      </details>
                    )}

                    {backOfHouseCount === 0 && removed.length === 0 && (
                      <div className="empty-state empty-state--inline">
                        <div className="empty-state__tray">🍳</div>
                        <p>
                          Nothing in the kitchen yet.{' '}
                          <button
                            type="button"
                            className="linklike"
                            onClick={() => navigate('/submit')}
                          >
                            Start a draft →
                          </button>
                        </p>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ProfileEditForm({
  profile,
  onCancel,
  onSaved,
}: {
  profile: Profile
  onCancel: () => void
  onSaved: (updated: Profile) => void | Promise<void>
}) {
  const [username, setUsername] = useState(profile.username)
  const [displayName, setDisplayName] = useState(profile.display_name ?? '')
  const [bio, setBio] = useState(profile.bio ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase) return
    setError(null)

    const cleanUsername = username.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      setError('Handle must be 3–24 characters: lowercase letters, numbers, underscores.')
      return
    }

    setSaving(true)
    const { data, error: dbError } = await supabase
      .from('profiles')
      .update({
        username: cleanUsername,
        display_name: displayName.trim() || null,
        bio: bio.trim() || null,
      })
      .eq('id', profile.id)
      .select()
      .single()
    setSaving(false)

    if (dbError) {
      setError(
        dbError.code === '23505'
          ? 'That handle is already taken.'
          : `Could not save: ${dbError.message}`,
      )
      return
    }
    await onSaved(data as Profile)
  }

  return (
    <form className="profile-edit" onSubmit={(e) => void submit(e)}>
      <h2>Edit profile</h2>

      <label className="field-label" htmlFor="edit-handle">
        Handle
      </label>
      <div className="handle-input">
        <span className="handle-input__at">@</span>
        <input
          id="edit-handle"
          className="text-input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          maxLength={24}
          required
        />
      </div>

      <label className="field-label" htmlFor="edit-display-name">
        Display name
      </label>
      <input
        id="edit-display-name"
        className="text-input"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        maxLength={48}
        placeholder="How your name appears"
      />

      <label className="field-label" htmlFor="edit-bio">
        Bio
      </label>
      <textarea
        id="edit-bio"
        className="text-input"
        value={bio}
        onChange={(e) => setBio(e.target.value)}
        maxLength={280}
        rows={3}
        placeholder="A short bio (280 characters max)"
      />

      {error && <div className="auth-error">{error}</div>}

      <div className="profile-edit__actions">
        <button type="submit" className="btn btn--serve" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  )
}

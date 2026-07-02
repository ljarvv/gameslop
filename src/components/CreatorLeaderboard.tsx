import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { FilterDropdown, type DropdownOption } from './FilterDropdown'
import { GamePreview } from './GamePreview'
import { useAuth } from '../auth/AuthProvider'
import { fetchCreatorLeaderboard } from '../lib/creators'
import { fetchPreviewGames } from '../lib/games'
import { compactNumber, formatPlaytime } from '../lib/format'
import type { CreatorRow, CreatorSort, PreviewGame, TimeKey } from '../lib/types'
import {
  feedKey,
  isFeedSnapshotStale,
  readFeedFilters,
  readFeedSnapshot,
  writeFeedFilters,
  writeFeedSnapshot,
} from '../lib/feedCache'

/** What the creators board snapshots so a return restores it (board rows + hero covers). */
type CreatorsSnap = { rows: CreatorRow[]; previews: Record<string, PreviewGame> }

const SORT_OPTIONS: DropdownOption<CreatorSort>[] = [
  { value: 'top', label: 'Most Beloved' },
  { value: 'playtime', label: 'Most Playtime' },
  { value: 'cursed', label: 'Most Cursed' },
]

const TIME_OPTIONS: DropdownOption<TimeKey>[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All-time' },
]

// Each board now ranks by a TOTAL across all the creator's games, so these
// captions describe the tally — not a single "best" game (see migration 41).
const METRIC_LABEL: Record<CreatorSort, string> = {
  top: 'upvotes',
  playtime: 'total playtime',
  cursed: 'curses',
}

const BOARD_LABEL: Record<CreatorSort, string> = {
  top: 'Most Beloved',
  playtime: 'Most Playtime',
  cursed: 'Most Cursed',
}

// Lowercase time phrasing for the you-dock sub-line ("this week", etc.).
const TIME_PHRASE: Record<TimeKey, string> = {
  today: 'today',
  week: 'this week',
  month: 'this month',
  year: 'this year',
  all: 'all-time',
}

/** A row's tier in the single ledger — drives layout, weight, and accent.
 *  throne = #1, contender = #2/#3 (or every row on a sparse early board),
 *  ledger = the field (#4+). */
type Tier = 'throne' | 'contender' | 'ledger'

// The two secondary stats shown on a ledger row (the active board metric is
// the big right-hand value, so it's never repeated here). Curated per board,
// not the old full 5-stat strip — that duplication was the density culprit.
const STAT = {
  top: { icon: '▲', get: (r: CreatorRow) => compactNumber(r.best_score) },
  plays: { icon: '▶', get: (r: CreatorRow) => compactNumber(r.total_plays) },
  playtime: { icon: '⏱', get: (r: CreatorRow) => formatPlaytime(r.total_playtime_seconds) },
  cursed: { icon: '☠', get: (r: CreatorRow) => compactNumber(r.best_cursed) },
  games: { icon: '🎮', get: (r: CreatorRow) => String(r.games_count) },
} as const
type StatKey = keyof typeof STAT
const SECONDARY_STATS: Record<CreatorSort, StatKey[]> = {
  top: ['plays', 'games'],
  playtime: ['plays', 'games'],
  cursed: ['plays', 'games'],
}

function getMetric(row: CreatorRow, sort: CreatorSort): number {
  if (sort === 'playtime') return row.total_playtime_seconds
  if (sort === 'cursed') return row.best_cursed
  return row.best_score
}
function formatMetric(row: CreatorRow, sort: CreatorSort): string {
  if (sort === 'playtime') return formatPlaytime(row.total_playtime_seconds)
  return compactNumber(getMetric(row, sort))
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Smooth-scroll the viewer's in-list row to centre, flash its left-rail, and
 *  move keyboard focus onto it. Triggered by the sticky you-dock. */
function jumpToYou() {
  const el = document.getElementById('lb-you')
  if (!el) return
  const reduce = prefersReducedMotion()
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  if (!reduce) {
    // Restart the one-shot rail flash cleanly even if it's fired before.
    el.classList.remove('lb-flash')
    void el.offsetWidth
    el.classList.add('lb-flash')
    window.setTimeout(() => el.classList.remove('lb-flash'), 700)
  }
  // Land keyboard focus where you jumped, once the smooth-scroll has settled.
  el.setAttribute('tabindex', '-1')
  window.setTimeout(() => el.focus({ preventScroll: true }), reduce ? 0 : 420)
}

function Avatar({ row, className }: { row: CreatorRow; className?: string }) {
  return row.avatar_url ? (
    <img className={className} src={row.avatar_url} alt="" referrerPolicy="no-referrer" />
  ) : (
    <span className={`${className ?? ''} lb-creator__fallback`}>
      {row.username.charAt(0).toUpperCase()}
    </span>
  )
}

function MedalDisc({ rank, crown }: { rank: number; crown: boolean }) {
  const tone = rank === 1 ? 'gold' : rank === 2 ? 'silver' : 'bronze'
  return (
    <div className={`lb-disc lb-disc--${tone}`}>
      {crown && <span className="lb-disc__crown" aria-hidden="true">👑</span>}
      {rank}
    </div>
  )
}

function Cover({ row, preview }: { row: CreatorRow; preview: PreviewGame | undefined }) {
  return (
    <Link
      to={row.sig_slug ? `/g/${row.sig_slug}` : `/@${row.username}`}
      className="lb-cover"
      aria-label={row.sig_title ? `Play ${row.sig_title}` : `@${row.username}`}
    >
      {row.sig_slug && preview ? (
        <GamePreview
          sourceType={preview.source_type}
          code={preview.code}
          externalUrl={preview.external_url}
          title={preview.title}
          coverUrl={preview.cover_url}
          holderClassName="lb-cover__holder"
          frameClassName="lb-cover__frame"
        />
      ) : (
        <div className="lb-cover__holder">
          <div className="lb-cover__frame lb-cover__frame--empty mono">no slop yet</div>
        </div>
      )}
      {row.sig_title && <span className="lb-cover__play">▶ Play their best</span>}
    </Link>
  )
}

function CreatorIdent({ row }: { row: CreatorRow }) {
  return (
    <Link to={`/@${row.username}`} className="lb-who">
      <Avatar row={row} className="lb-who__avatar" />
      <span className="lb-who__names">
        <span className="lb-who__name">{row.display_name || row.username}</span>
        {row.sig_title ? (
          <span className="lb-who__sig mono">▶ {row.sig_title}</span>
        ) : (
          <span className="lb-who__handle mono">@{row.username}</span>
        )}
      </span>
    </Link>
  )
}

/** One row in the single ledger. Throne/contender carry a cover + huge metric
 *  + a metric label; ledger rows are a calm flat line with a curated 2-stat
 *  strip and a bare metric (the board filter names what it is). */
function Row({
  row,
  rank,
  tier,
  sort,
  preview,
  isYou,
  crowning,
}: {
  row: CreatorRow
  rank: number
  tier: Tier
  sort: CreatorSort
  preview: PreviewGame | undefined
  isYou: boolean
  crowning: boolean
}) {
  const rankClass = rank <= 3 ? ` lb-row--${rank}` : ''
  const cls =
    `lb-row lb-row--${tier}${rankClass}${isYou ? ' is-you' : ''}${crowning ? ' lb-crowning' : ''}`
  const id = isYou ? 'lb-you' : undefined
  const metric = formatMetric(row, sort)

  if (tier !== 'ledger') {
    return (
      <li className={cls} id={id} aria-current={isYou ? 'true' : undefined}>
        <MedalDisc rank={rank} crown={tier === 'throne'} />
        <Cover row={row} preview={preview} />
        <CreatorIdent row={row} />
        <div className="lb-metric">
          <span className="lb-metric__value">{metric}</span>
          <span className="lb-metric__label mono">{METRIC_LABEL[sort]}</span>
        </div>
      </li>
    )
  }

  return (
    <li className={cls} id={id} aria-current={isYou ? 'true' : undefined}>
      <div className="lb-rank">{rank}</div>
      <CreatorIdent row={row} />
      <div className="lb-stats mono">
        {SECONDARY_STATS[sort].map((k) => (
          <span key={k} className="lb-stat">
            {STAT[k].icon} {STAT[k].get(row)}
          </span>
        ))}
      </div>
      <div className="lb-metric lb-metric--ledger">
        <span className="lb-metric__value" aria-label={`${metric} ${METRIC_LABEL[sort]}`}>
          {metric}
        </span>
      </div>
    </li>
  )
}

/** The viewer's own line, docked to the bottom of the viewport — but ONLY while
 *  their real row is scrolled off-screen (an IntersectionObserver on #lb-you
 *  mounts/unmounts it, so it's gone from the tab order when the row is visible).
 *  The whole bar is the jump button. */
function YouDock({
  me,
  rank,
  sort,
  timeframe,
  delta,
}: {
  me: CreatorRow
  rank: number
  sort: CreatorSort
  timeframe: TimeKey
  delta: number | null
}) {
  const [docked, setDocked] = useState(false)
  useEffect(() => {
    const el = document.getElementById('lb-you')
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => setDocked(!entry.isIntersecting),
      // Count the bottom strip where the dock sits as "off-screen", so the dock
      // appears as your row slides behind it rather than under it.
      { rootMargin: '0px 0px -84px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  if (!docked) return null

  const champion = rank === 1
  const deltaText =
    delta && delta !== 0 ? `${delta > 0 ? '▲' : '▼'}${Math.abs(delta)} since you last looked` : null
  return (
    <button
      type="button"
      className="lb-you-dock"
      onClick={jumpToYou}
      aria-label="Jump to your spot on the board"
    >
      <span className="lb-you-dock__chip mono">{champion ? '👑' : `#${rank}`}</span>
      <Avatar row={me} className="lb-you-dock__avatar" />
      <span className="lb-you-dock__txt">
        <span className="lb-you-dock__line">
          {champion ? "You're holding the throne" : `You — #${rank} in ${BOARD_LABEL[sort]}`}
        </span>
        <span className="lb-you-dock__sub mono">
          {TIME_PHRASE[timeframe]}
          {deltaText && (
            <>
              {' · '}
              <span className={`lb-you-dock__delta--${delta! > 0 ? 'up' : 'down'}`}>{deltaText}</span>
            </>
          )}
        </span>
      </span>
      <span className="lb-you-dock__metric">{formatMetric(me, sort)}</span>
      <span className="lb-you-dock__jump" aria-hidden="true">↑</span>
    </button>
  )
}

export function CreatorLeaderboard({ active = true }: { active?: boolean } = {}) {
  const { user } = useAuth()

  // Seed from the viewer's remembered creators filter + any matching snapshot, so a return (from a
  // profile/route) starts where it left off. `active` is false while the Games section is showing:
  // the board stays MOUNTED (so toggling back doesn't reload it), but pauses its scroll tracking and
  // won't refetch until it's shown again.
  const savedFilters = readFeedFilters('creators')
  const initSort = (savedFilters?.sort as CreatorSort | undefined) ?? 'top'
  const initTimeframe = savedFilters?.timeframe ?? 'all'
  const initSnap = readFeedSnapshot<CreatorsSnap>(feedKey('creators', initSort, initTimeframe))

  const [sort, setSort] = useState<CreatorSort>(initSort)
  const [timeframe, setTimeframe] = useState<TimeKey>(initTimeframe)
  const [rows, setRows] = useState<CreatorRow[] | null>(initSnap?.data.rows ?? null)
  const [previews, setPreviews] = useState<Record<string, PreviewGame>>(initSnap?.data.previews ?? {})

  // The viewer's "since you last looked" rank delta (client-side fallback), and the one-shot throne
  // crowning flag.
  const [delta, setDelta] = useState<number | null>(null)
  const [crowning, setCrowning] = useState(false)
  const deltaByKeyRef = useRef<Record<string, number | null>>({})

  const cacheKey = feedKey('creators', sort, timeframe)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const previewsRef = useRef(previews)
  previewsRef.current = previews
  const keyRef = useRef(cacheKey)
  keyRef.current = cacheKey
  const lastScrollRef = useRef(initSnap?.scrollY ?? 0)

  useEffect(() => {
    writeFeedFilters('creators', sort, timeframe)
  }, [sort, timeframe])

  // Restore-or-fetch when the board becomes active or its filter changes. A fresh snapshot seeds the
  // board and stops; a stale one seeds it then refetches in the background (no blank); a miss fetches
  // from scratch. While inactive it does nothing — the live rows persist, so no reload on toggle-back.
  useEffect(() => {
    if (!active) return
    let alive = true
    const snap = readFeedSnapshot<CreatorsSnap>(cacheKey)
    if (snap) {
      setRows(snap.data.rows)
      setPreviews(snap.data.previews)
      if (!isFeedSnapshotStale(snap)) return
    } else {
      setRows(null)
      setPreviews({})
    }
    void (async () => {
      const lb = await fetchCreatorLeaderboard(sort, timeframe)
      if (!alive) return
      setRows(lb)

      // Cover data for the hero rows' signature games — static images via GamePreview, NOT live
      // iframes (the feed renders no live games; see GamePreview). Only the top 3 carry a cover, so
      // this is a cheap ≤3-image fetch.
      const slugs = lb.slice(0, 3).map((r) => r.sig_slug).filter((s): s is string => Boolean(s))
      if (slugs.length > 0) {
        const games = await fetchPreviewGames(slugs)
        if (!alive) return
        const map: Record<string, PreviewGame> = {}
        for (const g of games) map[g.slug] = g
        setPreviews(map)
      }
    })()
    return () => {
      alive = false
    }
  }, [sort, timeframe, cacheKey, active])

  // The viewer's rank delta vs the last time they looked at THIS board+timeframe. Computed once per
  // key per mount (cached) so a background refetch can't blank it, and keyed by board+time so
  // switching filters never shows a bogus jump. localStorage is the store (no server rank-history
  // yet); the read is the delta, then we re-stamp the current rank. Fully guarded — never throws.
  useEffect(() => {
    if (!active || !user || !rows) {
      setDelta(null)
      return
    }
    const idx = rows.findIndex((r) => r.creator_id === user.id)
    if (idx === -1) {
      setDelta(null)
      return
    }
    const key = `gameslop:lb-rank-seen:${sort}:${timeframe}`
    if (key in deltaByKeyRef.current) {
      setDelta(deltaByKeyRef.current[key])
      return
    }
    const rank = idx + 1
    let d: number | null = null
    try {
      const raw = localStorage.getItem(key)
      const prev = raw ? (JSON.parse(raw) as { rank?: number; ts?: number }) : null
      const fresh = prev?.ts ? Date.now() - prev.ts < 30 * 24 * 3600 * 1000 : false
      if (prev && typeof prev.rank === 'number' && fresh) d = prev.rank - rank
      localStorage.setItem(key, JSON.stringify({ rank, ts: Date.now() }))
    } catch {
      d = null
    }
    deltaByKeyRef.current[key] = d
    setDelta(d)
  }, [active, user, rows, sort, timeframe])

  // Throne "crowning" one-shot — the first time you ever see the throne (gated by localStorage), on
  // a gold board only (the flourish is a gold moment; the cursed board has its own purple throb).
  useEffect(() => {
    if (!active || !rows || sort === 'cursed' || rows.length <= 3) return
    try {
      if (localStorage.getItem('gameslop:lb-throne-seen')) return
      localStorage.setItem('gameslop:lb-throne-seen', '1')
    } catch {
      return
    }
    setCrowning(true)
    const t = window.setTimeout(() => setCrowning(false), 900)
    return () => window.clearTimeout(t)
  }, [active, rows, sort])

  // While the board is showing, track scroll; when it stops showing (toggle to Games OR navigate off
  // the homepage) snapshot it (rows + previews + scroll) so a return restores the spot. Keyed on
  // `active` so the cleanup fires on the toggle, not just on unmount.
  useEffect(() => {
    if (!active) return
    lastScrollRef.current = window.scrollY
    const onScroll = () => {
      lastScrollRef.current = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      const rowsNow = rowsRef.current
      if (rowsNow) {
        writeFeedSnapshot<CreatorsSnap>(keyRef.current, {
          data: { rows: rowsNow, previews: previewsRef.current },
          scrollY: lastScrollRef.current,
          savedAt: Date.now(),
        })
      }
    }
  }, [active])

  // Restore the board's scroll the instant it becomes active — in a layout effect keyed on `active`,
  // so it runs in the SAME commit the board is un-hidden, BEFORE paint (no flash-to-top). Mirrors the
  // games feed; `lastScrollRef` holds the spot from when we left.
  useLayoutEffect(() => {
    if (!active) return
    window.scrollTo(0, lastScrollRef.current)
  }, [active])

  // A sparse early board (≤3 chefs) is the launch-day default, not a scale-down: render every row at
  // contender weight with NO throne and NO crown, so a lone #1 never gets a giant throne over a stub.
  const sparse = (rows?.length ?? 0) <= 3
  const myIdx = user && rows ? rows.findIndex((r) => r.creator_id === user.id) : -1

  return (
    <div className={`feed lb-page lb-page--${sort}`}>
      <header className="feed-head">
        <div className="feed-head__text">
          <h1 className="feed-head__title">Top chefs</h1>
          <p className="feed-head__blurb">
            The cooks behind the slop, ranked by whose games get played, favorited, and cursed the
            most. Serve something that goes hard and climb the board.
          </p>
        </div>
      </header>
      <div className="feed-filters">
        <FilterDropdown label="Board" value={sort} options={SORT_OPTIONS} onChange={setSort} />
        <FilterDropdown label="Time" value={timeframe} options={TIME_OPTIONS} onChange={setTimeframe} />
      </div>

      {rows === null ? (
        <div className="empty-state mono">tallying the chefs…</div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state__tray">👩‍🍳</div>
          <h1>No chefs ranked yet</h1>
          <p>Once games are served and played, their creators climb the board here.</p>
        </div>
      ) : (
        <>
          {user && myIdx === -1 && (
            <div className="lb-you-cta">
              You're not on the board yet — <Link to="/submit">serve some slop</Link> to climb on.
            </div>
          )}
          {sparse && (
            <p className="lb-early mono">
              Early days — the board fills out as more games get served and played.
            </p>
          )}
          <ol className="lb-board bloom-seq">
            {rows.map((row, i) => {
              const rank = i + 1
              const tier: Tier = sparse
                ? 'contender'
                : rank === 1
                  ? 'throne'
                  : rank <= 3
                    ? 'contender'
                    : 'ledger'
              return (
                <Fragment key={row.creator_id}>
                  {!sparse && rank === 4 && (
                    <li className="lb-field-label" aria-hidden="true">
                      <span className="mono">The field</span>
                    </li>
                  )}
                  <Row
                    row={row}
                    rank={rank}
                    tier={tier}
                    sort={sort}
                    preview={row.sig_slug ? previews[row.sig_slug] : undefined}
                    isYou={user?.id === row.creator_id}
                    crowning={crowning && tier === 'throne'}
                  />
                </Fragment>
              )
            })}
          </ol>

          {active && user && myIdx >= 0 && (
            <YouDock
              key={`${sort}:${timeframe}:${rows.length}:${rows[0]?.creator_id ?? ''}`}
              me={rows[myIdx]}
              rank={myIdx + 1}
              sort={sort}
              timeframe={timeframe}
              delta={delta}
            />
          )}
        </>
      )}
    </div>
  )
}

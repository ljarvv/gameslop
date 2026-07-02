import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Section } from '../components/Header'
import { FeedCard } from '../components/FeedCard'
import { Slopling, hasPose } from '../components/Slopling'
import { CreatorLeaderboard } from '../components/CreatorLeaderboard'
import { FilterDropdown, type DropdownOption } from '../components/FilterDropdown'
import { useAuth } from '../auth/AuthProvider'
import {
  fetchFeed,
  fetchMyInteractions,
  setCursed,
  setFavorite,
  setVote,
} from '../lib/games'
import {
  TIME_AWARE_SORTS,
  type FeedGame,
  type MyInteractions,
  type SortKey,
  type TimeKey,
} from '../lib/types'
import {
  feedKey,
  isFeedSnapshotStale,
  readFeedFilters,
  readFeedSnapshot,
  writeFeedFilters,
  writeFeedSnapshot,
} from '../lib/feedCache'

/** What the games feed snapshots into the session cache so a return restores it without refetching. */
type GamesSnap = { items: FeedGame[]; mine: MyInteractions }
const EMPTY_MINE: MyInteractions = { votes: {}, cursed: {}, favorited: {} }

const SORT_OPTIONS: DropdownOption<SortKey>[] = [
  { value: 'hot', label: 'Hot' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
  { value: 'playtime', label: 'Playtime' },
  { value: 'cursed', label: 'Cursed' },
]

const TIME_OPTIONS: DropdownOption<TimeKey>[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All-time' },
]

export function Home({
  section,
  onNeedLogin,
}: {
  section: Section
  onNeedLogin: () => void
}) {
  const { user } = useAuth()

  // Seed the filter from the viewer's last choice (so returning after a full Home unmount reopens
  // the same sort), and seed the list itself from any matching snapshot (so the first paint already
  // shows the cards — no loading flash on return). See src/lib/feedCache.ts.
  const savedFilters = readFeedFilters('games')
  const initSort = savedFilters?.sort ?? 'hot'
  const initTimeframe = savedFilters?.timeframe ?? 'week'
  const initSnap = readFeedSnapshot<GamesSnap>(
    feedKey('games', initSort, TIME_AWARE_SORTS.includes(initSort) ? initTimeframe : 'all'),
  )

  const [sort, setSort] = useState<SortKey>(initSort)
  const [timeframe, setTimeframe] = useState<TimeKey>(initTimeframe)
  const [games, setGames] = useState<FeedGame[] | null>(initSnap?.data.items ?? null)
  const [mine, setMine] = useState<MyInteractions>(initSnap?.data.mine ?? EMPTY_MINE)

  const timeApplies = TIME_AWARE_SORTS.includes(sort)
  const effTimeframe = timeApplies ? timeframe : 'all'
  const cacheKey = feedKey('games', sort, effTimeframe)

  // Latest-value mirrors for the save-on-leave cleanup (its closure must not capture stale state),
  // the live scroll position (tracked as the viewer scrolls, so it's correct the instant they click
  // away), and a pending scroll target to re-apply once the restored cards have rendered.
  const gamesRef = useRef(games)
  gamesRef.current = games
  const mineRef = useRef(mine)
  mineRef.current = mine
  const keyRef = useRef(cacheKey)
  keyRef.current = cacheKey
  const lastScrollRef = useRef(initSnap?.scrollY ?? 0)

  // Remember the viewer's filter choice (raw timeframe, so the dropdown reopens on the same window).
  useEffect(() => {
    writeFeedFilters('games', sort, timeframe)
  }, [sort, timeframe])

  const load = useCallback(
    async (background = false) => {
      if (!background) setGames(null)
      const feed = await fetchFeed(sort, effTimeframe)
      setGames(feed)
      setMine(await fetchMyInteractions(feed.map((g) => g.id), user?.id ?? null))
    },
    [sort, effTimeframe, user],
  )

  // Restore-or-fetch whenever the games feed becomes active or its filter changes. A matching
  // snapshot seeds the list instantly (no spinner) and queues its scroll position; a stale one also
  // refetches quietly in the background. No snapshot → a normal fetch from the top.
  useEffect(() => {
    if (section !== 'games') return
    const snap = readFeedSnapshot<GamesSnap>(cacheKey)
    if (snap) {
      setGames(snap.data.items)
      setMine(snap.data.mine)
      if (isFeedSnapshotStale(snap)) void load(true)
    } else {
      void load()
    }
  }, [section, cacheKey, load])

  // Track where the viewer has scrolled (passive) while the games feed is showing, so the position
  // saved on leave is the spot they were actually looking at — not a value clamped by the DOM swap.
  useEffect(() => {
    if (section !== 'games') return
    lastScrollRef.current = window.scrollY
    const onScroll = () => {
      lastScrollRef.current = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [section])

  // Save the view on the way out — toggling to Creators (Home stays mounted) OR leaving the homepage
  // (Home unmounts) both fire this cleanup, so one path restores everywhere.
  useEffect(() => {
    if (section !== 'games') return
    return () => {
      const items = gamesRef.current
      if (!items) return
      writeFeedSnapshot<GamesSnap>(keyRef.current, {
        data: { items, mine: mineRef.current },
        scrollY: lastScrollRef.current,
        savedAt: Date.now(),
      })
    }
  }, [section])

  // Restore the games feed's scroll the instant it becomes visible — keyed on `section` so it runs
  // in the SAME commit the feed is un-hidden, BEFORE paint (doing it in a post-paint effect flashed
  // the top first). `lastScrollRef` holds the spot from when we left (the listener is paused while
  // away); the cards' fixed-aspect boxes (.feed-card__preview) keep the page height correct now, so
  // the position lands on the exact card. Keyed on `section` only → never fires on a vote.
  useLayoutEffect(() => {
    if (section !== 'games') return
    window.scrollTo(0, lastScrollRef.current)
  }, [section])

  // Mount the creators board lazily on first visit, then keep it mounted (just hidden) so toggling
  // back to it doesn't reload — mirrors how the games feed below now stays mounted across the toggle.
  const [creatorsSeen, setCreatorsSeen] = useState(section === 'creators')
  useEffect(() => {
    if (section === 'creators') setCreatorsSeen(true)
  }, [section])

  // --- optimistic inline voting ---
  const handleVote = async (id: string, dir: -1 | 1) => {
    if (!user) {
      onNeedLogin()
      return
    }
    const prev = mine.votes[id] ?? 0
    const next = prev === dir ? 0 : dir
    const delta = next - prev

    setGames((gs) =>
      gs ? gs.map((g) => (g.id === id ? { ...g, score: g.score + delta } : g)) : gs,
    )
    setMine((m) => {
      const votes = { ...m.votes }
      if (next === 0) delete votes[id]
      else votes[id] = next
      return { ...m, votes }
    })
    await setVote(id, user.id, next)
  }

  const handleCursed = async (id: string) => {
    if (!user) {
      onNeedLogin()
      return
    }
    const on = !mine.cursed[id]
    setGames((gs) =>
      gs
        ? gs.map((g) => (g.id === id ? { ...g, cursed_count: g.cursed_count + (on ? 1 : -1) } : g))
        : gs,
    )
    setMine((m) => {
      const cursed = { ...m.cursed }
      if (on) cursed[id] = true
      else delete cursed[id]
      return { ...m, cursed }
    })
    await setCursed(id, user.id, on)
  }

  const handleFavorite = async (id: string) => {
    if (!user) {
      onNeedLogin()
      return
    }
    const on = !mine.favorited[id]
    setGames((gs) =>
      gs
        ? gs.map((g) => (g.id === id ? { ...g, loved_count: g.loved_count + (on ? 1 : -1) } : g))
        : gs,
    )
    setMine((m) => {
      const favorited = { ...m.favorited }
      if (on) favorited[id] = true
      else delete favorited[id]
      return { ...m, favorited }
    })
    await setFavorite(id, user.id, on)
  }

  return (
    <>
    <div className="feed" style={{ display: section === 'games' ? undefined : 'none' }}>
      <header className="feed-head">
        <div className="feed-head__text">
          <h1 className="feed-head__title">Now serving</h1>
          <p className="feed-head__blurb">
            Vibecoded browser games — hidden gems and glorious slop alike. All free, no login to
            play. Upvote the bangers, downvote the garbage, curse the cursed.
          </p>
        </div>
      </header>
      <div className="feed-filters">
        <FilterDropdown label="Sort" value={sort} options={SORT_OPTIONS} onChange={setSort} />
        {timeApplies && (
          <FilterDropdown
            label="Time"
            value={timeframe}
            options={TIME_OPTIONS}
            onChange={setTimeframe}
          />
        )}
      </div>

      {games === null ? (
        <div className="empty-state mono">
          <div className="empty-state__tray">
            <Slopling pose="loading" size={72} label="Loading" bob />
          </div>
          loading the tray…
        </div>
      ) : games.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state__tray">
            {hasPose('empty') ? <Slopling pose="empty" size={88} entrance bob /> : '🍽️'}
          </div>
          <h1>Nothing on the menu yet</h1>
          <p>
            GAMESLOP serves tiny vibecoded browser games — hidden gems and glorious slop alike. Be
            the first to serve something.
          </p>
        </div>
      ) : (
        <div className="feed-grid bloom-seq">
          {games.map((g) => (
            <FeedCard
              key={g.id}
              game={g}
              userVote={mine.votes[g.id] ?? 0}
              userCursed={Boolean(mine.cursed[g.id])}
              userFavorited={Boolean(mine.favorited[g.id])}
              activeSort={sort}
              onVote={handleVote}
              onCursed={handleCursed}
              onFavorite={handleFavorite}
            />
          ))}
        </div>
      )}
    </div>
    {creatorsSeen && (
      <div style={{ display: section === 'creators' ? undefined : 'none' }}>
        <CreatorLeaderboard active={section === 'creators'} />
      </div>
    )}
    </>
  )
}

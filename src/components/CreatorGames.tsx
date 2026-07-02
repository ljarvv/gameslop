import { useCallback, useEffect, useRef, useState } from 'react'
import { FeedCard } from './FeedCard'
import { FilterDropdown, type DropdownOption } from './FilterDropdown'
import { fetchFeed, fetchMyInteractions, setCursed, setFavorite, setVote } from '../lib/games'
import {
  TIME_AWARE_SORTS,
  type FeedGame,
  type MyInteractions,
  type SortKey,
  type TimeKey,
} from '../lib/types'

// No "Hot" here — that's a site-wide discovery ranking, not a catalogue sort.
const SORT_OPTIONS: DropdownOption<SortKey>[] = [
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

// Show two rows (on desktop) before asking the viewer to expand.
const PREVIEW_COUNT = 6

export function CreatorGames({
  creatorId,
  userId,
  handle,
  isOwn,
  onNeedLogin,
  pendingEdits,
  embedded = false,
  initialGames = null,
  initialMine,
}: {
  creatorId: string
  userId: string | null
  handle: string
  isOwn: boolean
  onNeedLogin: () => void
  /** Owner-only: parent game id → open-revision slug, for the "unserved edits" badge. */
  pendingEdits?: Record<string, string>
  /** Rendered inside a profile tab → the tab is the heading, so drop the in-section
   *  title/count and the top divider; keep the sort filters + description + grid. */
  embedded?: boolean
  /** The default 'new'/all view, prefetched by the profile so the grid renders
   *  immediately (the parent fetches it before its own metadata so it stays fast). When
   *  provided, the initial auto-fetch is skipped; a sort/timeframe change refetches live. */
  initialGames?: FeedGame[] | null
  initialMine?: MyInteractions
}) {
  const [sort, setSort] = useState<SortKey>('new')
  const [timeframe, setTimeframe] = useState<TimeKey>('all')
  const [games, setGames] = useState<FeedGame[] | null>(initialGames)
  const [mine, setMine] = useState<MyInteractions>(
    initialMine ?? { votes: {}, cursed: {}, favorited: {} },
  )
  const [expanded, setExpanded] = useState(false)

  const timeApplies = TIME_AWARE_SORTS.includes(sort)

  const load = useCallback(async () => {
    setGames(null)
    const feed = await fetchFeed(sort, timeApplies ? timeframe : 'all', 'all', creatorId)
    setGames(feed)
    setMine(await fetchMyInteractions(feed.map((g) => g.id), userId))
  }, [sort, timeframe, timeApplies, creatorId, userId])

  // Skip the initial auto-fetch when the parent seeded the default view — that data is
  // already in state. A later sort/timeframe change alters `load`'s identity and refetches.
  const skipNextLoad = useRef(initialGames !== null)
  useEffect(() => {
    if (skipNextLoad.current) {
      skipNextLoad.current = false
      return
    }
    void load()
  }, [load])

  const handleVote = async (id: string, dir: -1 | 1) => {
    if (!userId) {
      onNeedLogin()
      return
    }
    const prev = mine.votes[id] ?? 0
    const next = prev === dir ? 0 : dir
    const delta = next - prev
    setGames((gs) => (gs ? gs.map((g) => (g.id === id ? { ...g, score: g.score + delta } : g)) : gs))
    setMine((m) => {
      const votes = { ...m.votes }
      if (next === 0) delete votes[id]
      else votes[id] = next
      return { ...m, votes }
    })
    await setVote(id, userId, next)
  }

  const handleCursed = async (id: string) => {
    if (!userId) {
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
    await setCursed(id, userId, on)
  }

  const handleFavorite = async (id: string) => {
    if (!userId) {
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
    await setFavorite(id, userId, on)
  }

  const total = games?.length ?? 0
  const visible = games === null ? null : expanded ? games : games.slice(0, PREVIEW_COUNT)

  return (
    <section className={`profile-games${embedded ? ' profile-games--embedded' : ''}`}>
      <div className="profile-games__head">
        {!embedded && (
          <div className="section-title-row">
            <h2 className="section-heading">Served slop</h2>
            {games && <span className="mono-count">({total})</span>}
          </div>
        )}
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
      </div>

      {games === null ? (
        <div className="empty-state mono">loading…</div>
      ) : games.length === 0 ? (
        <div className="empty-state empty-state--inline">
          <div className="empty-state__tray">🥣</div>
          <p>
            {isOwn
              ? "You haven't served any slop yet."
              : `@${handle} hasn't served any slop yet.`}
          </p>
        </div>
      ) : (
        <>
          <div className="feed-grid bloom-seq">
            {visible!.map((g) => (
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
                pendingEditSlug={isOwn ? pendingEdits?.[g.id] : undefined}
                eager
              />
            ))}
          </div>

          {total > PREVIEW_COUNT && (
            <div className="see-more-row">
              <button
                type="button"
                className="see-more"
                onClick={() => setExpanded((e) => !e)}
                aria-expanded={expanded}
              >
                {expanded ? 'Show fewer ▴' : `See all ${total} served games ▾`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

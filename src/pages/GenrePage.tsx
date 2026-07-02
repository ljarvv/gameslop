import { useCallback, useEffect, useState } from 'react'
import { FeedCard } from '../components/FeedCard'
import { FilterDropdown, type DropdownOption } from '../components/FilterDropdown'
import { Slopling, hasPose } from '../components/Slopling'
import { NotFound } from './NotFound'
import { useAuth } from '../auth/AuthProvider'
import { fetchFeed, fetchMyInteractions, setCursed, setFavorite, setVote } from '../lib/games'
import { GENRE_BY_SLUG } from '../lib/genres'
import {
  TIME_AWARE_SORTS,
  type FeedGame,
  type MyInteractions,
  type SortKey,
  type TimeKey,
} from '../lib/types'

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

const EMPTY_MINE: MyInteractions = { votes: {}, cursed: {}, favorited: {} }

/** A genre landing page at /tag/<slug>: the genre's curated intro + its filtered
 *  feed. Mirrors the home feed's optimistic vote/curse/favorite interactions. The
 *  per-route <title>/meta/structured-data for SEO comes later with server rendering
 *  (see docs/seo-strategy.md); this sets document.title client-side for now. */
export function GenrePage({ slug, onNeedLogin }: { slug: string; onNeedLogin: () => void }) {
  const { user } = useAuth()
  const genre = GENRE_BY_SLUG[slug]

  const [sort, setSort] = useState<SortKey>('hot')
  const [timeframe, setTimeframe] = useState<TimeKey>('week')
  const [games, setGames] = useState<FeedGame[] | null>(null)
  const [mine, setMine] = useState<MyInteractions>(EMPTY_MINE)

  const timeApplies = TIME_AWARE_SORTS.includes(sort)
  const effTimeframe = timeApplies ? timeframe : 'all'

  useEffect(() => {
    if (!genre) return
    document.title = `${genre.name} — Vibecoded Browser Games | GAMESLOP`
    return () => {
      document.title = 'GAMESLOP — Free Vibecoded Browser Games, Served Daily'
    }
  }, [genre])

  const load = useCallback(async () => {
    if (!genre) return
    setGames(null)
    const feed = await fetchFeed(sort, effTimeframe, 'all', null, slug)
    setGames(feed)
    setMine(await fetchMyInteractions(feed.map((g) => g.id), user?.id ?? null))
  }, [genre, slug, sort, effTimeframe, user])

  useEffect(() => {
    void load()
  }, [load])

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

  if (!genre) return <NotFound />

  const lower = genre.name.toLowerCase()

  return (
    <div className="feed">
      <header className="feed-head">
        <div className="feed-head__text">
          <h1 className="feed-head__title">{genre.name} browser games</h1>
          <p className="feed-head__blurb">{genre.blurb}</p>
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
          <h2>No {lower} slop yet</h2>
          <p>Nobody's served a {lower} game yet. Be the first.</p>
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
  )
}

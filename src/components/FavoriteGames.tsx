import { useCallback, useEffect, useState } from 'react'
import { FeedCard } from './FeedCard'
import { FilterDropdown, type DropdownOption } from './FilterDropdown'
import { fetchFavorites, fetchMyInteractions, setCursed, setFavorite, setVote } from '../lib/games'
import type { FeedGame, MyInteractions, SortKey } from '../lib/types'

// Recency-first by default; the others re-rank the (bounded, ≤100) favorites
// client-side — no refetch, since we already have every favorited game in hand.
// The 'loved' sort value is the DB/wire name for recency order (kind='loved').
const SORT_OPTIONS: DropdownOption<SortKey>[] = [
  { value: 'loved', label: 'Recently favorited' },
  { value: 'top', label: 'Top' },
  { value: 'playtime', label: 'Playtime' },
  { value: 'cursed', label: 'Cursed' },
]

// Show two rows (on desktop) before asking the viewer to expand.
const PREVIEW_COUNT = 6

/**
 * "Favorited slop" — the games this profile's owner has ★'d (any creator),
 * most-recently-favorited first. Same cards as "Served slop". Interactive: the
 * viewer can vote/curse/favorite from here too. If you're viewing your OWN list
 * and un-favorite a game, it drops out of the list (curate your shelf).
 */
export function FavoriteGames({
  profileId,
  viewerId,
  handle,
  isOwn,
  onNeedLogin,
  embedded = false,
}: {
  profileId: string
  viewerId: string | null
  handle: string
  isOwn: boolean
  onNeedLogin: () => void
  /** Rendered inside a profile tab → drop the in-section title/count + top divider
   *  (the tab is the heading); keep the sort filter + description + grid. */
  embedded?: boolean
}) {
  const [games, setGames] = useState<FeedGame[] | null>(null)
  const [mine, setMine] = useState<MyInteractions>({ votes: {}, cursed: {}, favorited: {} })
  const [expanded, setExpanded] = useState(false)
  const [sort, setSort] = useState<SortKey>('loved')

  const load = useCallback(async () => {
    setGames(null)
    const g = await fetchFavorites(profileId)
    setGames(g)
    setMine(await fetchMyInteractions(g.map((x) => x.id), viewerId))
  }, [profileId, viewerId])

  useEffect(() => {
    void load()
  }, [load])

  const handleVote = async (id: string, dir: -1 | 1) => {
    if (!viewerId) {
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
    await setVote(id, viewerId, next)
  }

  const handleCursed = async (id: string) => {
    if (!viewerId) {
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
    await setCursed(id, viewerId, on)
  }

  const handleFavorite = async (id: string) => {
    if (!viewerId) {
      onNeedLogin()
      return
    }
    const on = !mine.favorited[id]
    // Don't yank the card out on un-favorite — the star just goes grey and the
    // card stays put, so the change isn't jarring and an accidental un-favorite
    // can be undone in place. It drops from the list on the next load (when
    // fetchFavorites no longer returns it).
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
    await setFavorite(id, viewerId, on)
  }

  const total = games?.length ?? 0
  const sorted =
    games === null
      ? null
      : sort === 'top'
        ? [...games].sort((a, b) => b.score - a.score)
        : sort === 'playtime'
          ? [...games].sort((a, b) => b.playtime_seconds - a.playtime_seconds)
          : sort === 'cursed'
            ? [...games].sort((a, b) => b.cursed_count - a.cursed_count)
            : games // 'loved' = the fetched most-recently-favorited order
  const visible = sorted === null ? null : expanded ? sorted : sorted.slice(0, PREVIEW_COUNT)

  return (
    <section className={`profile-games${embedded ? ' profile-games--embedded' : ''}`}>
      {/* When embedded the only head content is the sort filter (gated on having
          favorites); skip the head entirely otherwise so it leaves no empty gap. */}
      {(!embedded || (games !== null && games.length > 0)) && (
        <div className="profile-games__head">
          {!embedded && (
            <div className="section-title-row">
              <h2 className="section-heading">Favorited slop</h2>
              {games && <span className="mono-count">({total})</span>}
            </div>
          )}
          {games && games.length > 0 && (
            <div className="feed-filters">
              <FilterDropdown label="Sort" value={sort} options={SORT_OPTIONS} onChange={setSort} />
            </div>
          )}
        </div>
      )}

      {games === null ? (
        <div className="empty-state mono">loading…</div>
      ) : games.length === 0 ? (
        <div className="empty-state empty-state--inline">
          <div className="empty-state__tray">⭐</div>
          <p>
            {isOwn
              ? 'No favorites yet — tap ★ on any game to save it to your shelf.'
              : `@${handle} hasn't favorited any slop yet.`}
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
                {expanded ? 'Show fewer ▴' : `See all ${total} favorites ▾`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

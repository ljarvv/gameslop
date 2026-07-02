import { Link } from 'react-router-dom'
import { GamePreview } from './GamePreview'
import { DeviceBadge } from './DeviceBadge'
import { FavoriteButton } from './FavoriteButton'
import { VoteControl, CursedButton } from './Reactions'
import { compactNumber, formatPlaytime } from '../lib/format'
import { genreName } from '../lib/genres'
import type { FeedGame, SortKey } from '../lib/types'

interface FeedCardProps {
  game: FeedGame
  userVote: -1 | 0 | 1
  userCursed: boolean
  userFavorited: boolean
  activeSort: SortKey
  onVote: (id: string, dir: -1 | 1) => void
  onCursed: (id: string) => void
  onFavorite: (id: string) => void
  /** If set, the owner has an open working copy of this game — show a badge that
   *  jumps straight to its draft. Only passed on the owner's own profile. */
  pendingEditSlug?: string
  /** Eager-load the cover (vs. lazy). On for the profile grids so the bottom cards'
   *  images download from the start and are ready when the bloom cascade reveals them. */
  eager?: boolean
}

export function FeedCard({
  game,
  userVote,
  userCursed,
  userFavorited,
  activeSort,
  onVote,
  onCursed,
  onFavorite,
  pendingEditSlug,
  eager,
}: FeedCardProps) {
  // Net votes and the cursed count live on the action bar below, so the
  // metadata row only carries the non-redundant stats: playtime and plays.
  const stats: { key: SortKey | 'plays'; node: React.ReactNode }[] = [
    { key: 'playtime', node: <>⏱ {formatPlaytime(game.playtime_seconds)}</> },
    { key: 'plays', node: <>▶ {compactNumber(game.play_count)}</> },
  ]

  return (
    <article className="feed-card">
      {pendingEditSlug && (
        <Link
          to={`/preview/${pendingEditSlug}`}
          className="feed-card__edit-badge"
          title="You have unserved edits to this game — continue editing"
        >
          ✏️ Unserved edits
        </Link>
      )}
      <Link to={`/g/${game.slug}`} className="feed-card__preview" aria-label={`Play ${game.title}`}>
        <GamePreview
          sourceType={game.source_type}
          code={game.code}
          externalUrl={game.external_url}
          title={game.title}
          coverUrl={game.cover_url}
          holderClassName="feed-card__holder"
          frameClassName="feed-card__frame"
          eager={eager}
        />
        <span className="feed-card__play-hint" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26">
            <path d="M8 5.2v13.6L19 12z" fill="currentColor" />
          </svg>
        </span>
      </Link>

      <div className="feed-card__body">
        <Link to={`/g/${game.slug}`} className="feed-card__title">
          {game.title}
        </Link>

        <div className="feed-card__byline">
          <Link to={`/@${game.creator_username}`} className="feed-card__creator">
            {game.creator_avatar_url ? (
              <img src={game.creator_avatar_url} alt="" referrerPolicy="no-referrer" />
            ) : (
              <span className="feed-card__creator-fallback">
                {game.creator_username.charAt(0).toUpperCase()}
              </span>
            )}
            <span>@{game.creator_username}</span>
          </Link>
          {/* Mobile-friendly flag as a quiet chip beside the creator; renders
              nothing for desktop-only games. Tints to a warning when the
              community poll disputes the claim. Keeps the facts line below as
              pure reception numbers. */}
          <DeviceBadge
            device={game.device_optimization}
            full
            works={game.mobile_works}
            broken={game.mobile_broken}
            className="feed-card__device-tag"
          />
        </div>

        {/* Always rendered (even if short) so the 2-line space is reserved and
            the deck never shifts. */}
        <p className="feed-card__desc">{game.description}</p>

        {/* Always rendered (even with zero tags) so the row's height is reserved
            and a tagless game keeps the exact same card height as a tagged one. */}
        <div className="feed-card__genres">
          {game.genres?.map((slug) => (
            <Link key={slug} to={`/tag/${slug}`} className="genre-tag">
              {genreName(slug)}
            </Link>
          ))}
        </div>

        {/* The facts you READ — playtime/plays — promoted to the last line of
            the body so the seam below splits passive info (here) from the active
            verdict controls (the deck). */}
        <div className="feed-card__statrow mono">
          {stats.map((s) => (
            <span
              key={s.key}
              className={`feed-stat ${s.key === activeSort ? 'is-active' : ''}`}
            >
              {s.node}
            </span>
          ))}
        </div>
      </div>

      {/* THE SEAM — the action deck is a sibling of the body (not inside it), so
          its top hairline runs full-bleed edge-to-edge like the preview's bottom
          border: the card reads as three stacked panes — screen / facts / verdict.
          Community signals (vote · curse) group on the left with a soft divider
          fencing the vote pair from the curse; your private save (favorite) is set
          apart on the right. Bare de-boxed glyphs throughout — no pills, no tabs. */}
      <div className="feed-card__deck">
        <div className="feed-card__reacts">
          <VoteControl
            score={game.score}
            userVote={userVote}
            onVote={(dir) => onVote(game.id, dir)}
            showDownvote={false}
          />
          <span className="react-divider" aria-hidden="true" />
          <CursedButton
            count={game.cursed_count}
            active={userCursed}
            onClick={() => onCursed(game.id)}
          />
        </div>

        <FavoriteButton favorited={userFavorited} onClick={() => onFavorite(game.id)} />
      </div>
    </article>
  )
}

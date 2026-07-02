import { Link } from 'react-router-dom'
import type { Game, GameWithCreator } from '../lib/types'

/** A clickable game tile (tilt + light-sweep on hover via .game-card CSS). */
export function GameCard({
  game,
  pendingEditSlug,
}: {
  game: Game | GameWithCreator
  /** Owner-only: set when this game has an open working copy — flags "unserved
   *  edits" on the tile (e.g. an unlisted game mid-edit in "In the kitchen"). */
  pendingEditSlug?: string
}) {
  const creator = 'creator' in game ? game.creator : null
  const isDraft = game.status === 'draft'
  // Drafts (only the owner ever sees these) jump back into the preview flow.
  const to = isDraft ? `/preview/${game.slug}` : `/g/${game.slug}`
  const statusLabel = game.status === 'unpublished' ? 'unlisted' : game.status

  return (
    <Link to={to} className="game-card">
      {game.status !== 'published' && (
        <div className={`game-card__status mono ${isDraft ? 'is-draft' : ''}`}>{statusLabel}</div>
      )}
      <div className="game-card__title">{game.title}</div>
      {game.description && <div className="game-card__desc">{game.description}</div>}
      {creator && <div className="game-card__chef mono">@{creator.username}</div>}
      {isDraft && <div className="game-card__continue mono">Continue cooking →</div>}
      {pendingEditSlug && (
        <div className="game-card__edit-note mono">✏️ Unserved edits</div>
      )}
    </Link>
  )
}

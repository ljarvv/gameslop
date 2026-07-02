import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { GamePlayer } from '../components/GamePlayer'
import { fetchGameBySlug } from '../lib/games'
import { ORIENT_PRIORITY, type OrientChoice } from '../lib/player'
import type { GameWithCreator } from '../lib/types'
import { NotFound } from './NotFound'

/**
 * The full-window "theater" — `/play/<slug>`. Renders JUST the game, filling the
 * browser window (not the OS fullscreen; the tab/browser chrome stays). One route
 * serves both code (`srcdoc`) and URL games via the same framing engine: a
 * responsive game fills + FOV-resizes, a fixed/slop game letterboxes, and a
 * competitive 2D game stays fairness-locked — its nature decides, exactly like in
 * the page player. The "open in new tab" button on every game page opens this.
 *
 * For URL games we keep players ON gameslop.io (the game is iframed here, not the
 * raw external site); an "open original ↗" escape hatch covers the rare game that
 * refuses to be embedded.
 */
export function PlayPage({ slug }: { slug: string }) {
  const { user, profile } = useAuth()
  const [game, setGame] = useState<GameWithCreator | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'notfound'>('loading')
  // A pop-out inherits the shape that was toggled on the page it came from, carried in `?shape=`.
  // Seeds the player's starting stop; ignored if it isn't one of this game's declared shapes.
  const [params] = useSearchParams()
  const rawShape = params.get('shape')
  const initialShape = ORIENT_PRIORITY.includes(rawShape as OrientChoice)
    ? (rawShape as OrientChoice)
    : undefined

  useEffect(() => {
    let alive = true
    setStatus('loading')
    setGame(null)
    void fetchGameBySlug(slug).then((g) => {
      if (!alive) return
      if (!g) {
        setStatus('notfound')
        return
      }
      setGame(g)
      setStatus('ready')
    })
    return () => {
      alive = false
    }
  }, [slug])

  useEffect(() => {
    if (game) document.title = `${game.title} — GAMESLOP`
    return () => {
      document.title = 'GAMESLOP — fresh slop, served daily'
    }
  }, [game])

  if (status === 'notfound') return <NotFound />
  if (status === 'loading' || !game) {
    return <div className="empty-state mono">loading game…</div>
  }

  const isOwner = user !== null && user.id === game.creator_id
  const isAdmin = profile?.is_admin ?? false
  const canPlay = game.status !== 'removed' || isOwner || isAdmin
  const externalUrl = game.source_type === 'url' ? game.external_url : null

  return (
    <div className="play-page">
      <nav className="play-page__bar">
        <Link to={`/g/${game.slug}`} className="play-page__back" title="Back to the game page">
          <span aria-hidden="true">←</span> GAMESLOP
        </Link>
        <span className="play-page__title mono">{game.title}</span>
        {externalUrl && (
          <a
            className="play-page__orig"
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open the creator's original site in a new tab"
          >
            open original ↗
          </a>
        )}
      </nav>

      <div className="play-page__stage">
        <GamePlayer
          game={game}
          sizeMode={game.best_player_size ?? 'auto_fit'}
          canPlay={canPlay}
          fillViewport
          initialShape={initialShape}
        />
      </div>
    </div>
  )
}

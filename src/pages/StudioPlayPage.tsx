import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { GamePlayer } from '../components/GamePlayer'
import { ORIENT_PRIORITY, type OrientChoice } from '../lib/player'
import type { Game } from '../lib/types'

/**
 * GameSlop Studio "pop-out" theater — `/play-studio`. A full-window, RESIZABLE
 * preview of the current Studio working copy, read from THIS browser's localStorage
 * (the scratch the editor autosaves). No login, no draft, no DB — so a guest can
 * pop out and resize to see how their game adapts. Defaults to FILL (fov_mode
 * 'expand') so resizing reveals the behavior. The game still runs in the same
 * sandboxed iframe as everywhere else (GamePlayer → GameFrame → buildGameDoc), so
 * there's no new security surface — this page is ours; the game is walled off.
 *
 * Once the game is Served it has a real slug, and the pop-out switches to the
 * shareable, cross-device `/play/<slug>` instead of this local scratch.
 */
function loadScratch(): { title: string; html: string } | null {
  try {
    const s = localStorage.getItem('gameslop.studio.draft')
    if (!s) return null
    const d = JSON.parse(s) as { title?: string; html?: string }
    if (!d.html) return null
    return { title: d.title || 'Studio preview', html: d.html }
  } catch {
    return null
  }
}

export function StudioPlayPage() {
  const [params] = useSearchParams()
  const rawShape = params.get('shape')
  const initialShape = ORIENT_PRIORITY.includes(rawShape as OrientChoice)
    ? (rawShape as OrientChoice)
    : undefined
  const [scratch] = useState(loadScratch)

  useEffect(() => {
    document.title = scratch ? `${scratch.title} — Studio preview` : 'Studio preview — GAMESLOP'
    return () => {
      document.title = 'GAMESLOP — fresh slop, served daily'
    }
  }, [scratch])

  if (!scratch) {
    return (
      <div className="empty-state">
        <div className="empty-state__tray">🎮</div>
        <h1>Nothing to preview yet</h1>
        <p>Generate a game in GameSlop Studio, then pop it out to test it here.</p>
        <p style={{ marginTop: 16 }}>
          <Link className="btn btn--serve" to="/studio">
            Open Studio
          </Link>
        </p>
      </div>
    )
  }

  // A synthetic, unsaved game: raw passthrough in-page (the game frames itself, no
  // GameSlop letterbox) + FILL on resize. detectShape lets the engine classify it
  // (it has no baked columns), so the orientation toggle + fill behavior are correct.
  const game: Game = {
    id: 'studio-preview',
    creator_id: '',
    title: scratch.title,
    slug: '',
    description: '',
    genres: [],
    cover_url: null,
    cover_is_auto: null,
    source_type: 'code',
    code: scratch.html,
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
  }

  return (
    <div className="play-page">
      <nav className="play-page__bar">
        <Link to="/studio" className="play-page__back" title="Back to Studio">
          <span aria-hidden="true">←</span> Studio
        </Link>
        <span className="play-page__title mono">{scratch.title} · preview</span>
      </nav>

      <div className="play-page__stage">
        <GamePlayer game={game} sizeMode="auto_fit" detectShape fillViewport initialShape={initialShape} />
      </div>
    </div>
  )
}

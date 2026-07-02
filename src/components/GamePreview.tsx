import { useState } from 'react'
import { Slopling } from './Slopling'
import type { GameSource } from '../lib/types'

/**
 * Static thumbnail for a game in feeds / the leaderboard podium.
 *
 * The feed renders NO live game iframes. A sandboxed game runs its JS on the
 * page's SHARED main thread, so a single heavy game blocks the feed's render and
 * janks the bloom + scroll around it — and we can't predict what untrusted game
 * code costs per frame. Instead we show the game's static cover (an uploaded
 * image or its captured first frame); a game that doesn't have one yet shows a
 * calm branded placeholder until one is captured. The cover capture pipeline runs
 * the game once, off the feed, and stores a still — see the cover-capture code.
 *
 * Shared by the feed (FeedCard), profile grid, and the leaderboard podium.
 */
export function GamePreview({
  title,
  coverUrl,
  holderClassName = 'game-preview__holder',
  frameClassName = 'game-preview__frame',
  eager = false,
}: {
  /** Kept on the type so feed call-sites can spread game fields uniformly; the
   *  static preview only needs the cover. The capture pipeline reads code/url. */
  sourceType?: GameSource
  code?: string | null
  externalUrl?: string | null
  title: string
  /** The static cover image — an uploaded thumbnail or a captured first frame. */
  coverUrl?: string | null
  holderClassName?: string
  frameClassName?: string
  /** Start downloading the cover immediately instead of lazily. Used where the card
   *  is part of a load-in cascade (e.g. the profile grids) so the image is already in
   *  by the time the bloom reveals the card — the download starts from page load, the
   *  bloom still controls when it's *shown*. The long discovery feed stays lazy. */
  eager?: boolean
}) {
  // Fade the cover in once it decodes (a bobbing slopling covers the brief wait),
  // so cards reveal uniformly instead of popping in cold.
  const [loaded, setLoaded] = useState(false)

  return (
    <div className={holderClassName} style={{ position: 'relative' }}>
      {coverUrl ? (
        <>
          <div className={`gp-skeleton${loaded ? ' is-hidden' : ''}`} aria-hidden="true">
            <span className="gp-skeleton__bob">
              <Slopling pose="idle" size={46} />
            </span>
          </div>
          <img
            ref={(el) => {
              if (el?.complete && !loaded) setLoaded(true) // cached → no skeleton flash
            }}
            className={`${frameClassName} gp-frame${loaded ? ' is-loaded' : ''}`}
            src={coverUrl}
            alt={`${title} thumbnail`}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            style={{ objectFit: 'cover' }}
            onLoad={() => setLoaded(true)}
          />
        </>
      ) : (
        // No cover yet — a calm, static branded placeholder (no animation, no
        // iframe). Replaced by the captured first frame once one exists.
        <div className="gp-placeholder" aria-hidden="true">
          <Slopling pose="idle" size={46} />
        </div>
      )}
    </div>
  )
}

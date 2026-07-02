import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import {
  GAME_SANDBOX,
  GAME_ALLOW,
  assertSafeSandbox,
  sandboxForUrl,
  buildGameDoc,
} from '../lib/sandbox'
import { frameOverrides, gameIntervention } from '../lib/player'
import { readGameSave, writeGameSave } from '../lib/gameSave'
import type { Game } from '../lib/types'

/**
 * Renders a user-submitted game inside the secure sandbox.
 * - source_type 'code' → srcdoc with CSP, opaque null origin, strict sandbox
 *   (no allow-same-origin — it runs on OUR origin).
 * - source_type 'url'  → src to the external game; a cross-origin URL gets
 *   allow-same-origin (via sandboxForUrl) so the hosted game's cookies/storage/
 *   server connections work, while the same-origin policy still walls it off
 *   from gameslop.io. Only a same-origin URL falls back to the strict sandbox.
 *
 * `frameRef` exposes the underlying <iframe> (so the player can match
 * postMessage e.source to a specific frame). `eager` forces immediate load —
 * needed for the off-screen orientation probe, which lazy-loading would skip.
 *
 * `persist` (the real play frame only) wires up LOCAL saved progress: the game's
 * localStorage shim (see buildGameDoc) flushes changes here and we store them in
 * this browser keyed by game id. Detection probes / previews pass persist=false,
 * so they get a working but in-memory storage and never write anything.
 */
export function GameFrame({
  game,
  title,
  style,
  eager = false,
  frameRef,
  persist = false,
  errorBeacon = false,
}: {
  game: Game
  title: string
  style?: CSSProperties
  eager?: boolean
  frameRef?: (el: HTMLIFrameElement | null) => void
  persist?: boolean
  /** EDITOR-ONLY (GameSlop Studio): forward runtime/console errors to the parent so
   *  the editor can show them. Off by default → the public player is unchanged. */
  errorBeacon?: boolean
}) {
  // Our own handle on the iframe (to match postMessage e.source for save flushes),
  // fanned out to the caller's frameRef too.
  const innerRef = useRef<HTMLIFrameElement | null>(null)
  const setFrame = (el: HTMLIFrameElement | null) => {
    innerRef.current = el
    frameRef?.(el)
  }

  const sandbox =
    game.source_type === 'url' && game.external_url
      ? sandboxForUrl(game.external_url, window.location.origin)
      : assertSafeSandbox(GAME_SANDBOX)

  const srcDoc = useMemo(() => {
    if (game.source_type !== 'code' || !game.code) return undefined
    // Raw games (and the matching granular overrides) drop the cabinet shims so we
    // leave the game alone; cabinet games (the default) get the full machinery as
    // before. MUST mirror worldLock/allowPinch in GamePlayer so the in-frame shims
    // and the parent's world-lock messages agree.
    const raw = gameIntervention(game) === 'raw'
    const ov = frameOverrides(game)
    return buildGameDoc(game.code, {
      dprShim: !raw && !ov.has('no_world_lock'),
      zoomBlock: !raw && !ov.has('allow_pinch_zoom'),
      lockView: !raw && !ov.has('no_world_lock'),
      // Hydrate the game's localStorage from this browser's saved progress (real
      // play frame only). Probes/previews start empty and never persist.
      save: persist ? readGameSave(game.id) : null,
      persistSave: persist,
      errorBeacon,
    })
  }, [game.source_type, game.code, game.intervention_level, game.frame_overrides, game.id, persist, errorBeacon])

  // Persist saved progress to THIS browser (gameslop.io localStorage), keyed by
  // game id. The sandboxed game can't use storage itself (opaque null origin), so
  // its shim posts changes here. We validate e.source against THIS iframe (so no
  // other frame can write our save) and the PARENT owns the key (so one game can't
  // touch another's). Local only, no account — works for guests.
  useEffect(() => {
    if (!persist || game.source_type !== 'code') return
    const onMsg = (e: MessageEvent) => {
      if (e.source !== innerRef.current?.contentWindow) return
      const data = e.data as { __gameslop_save_set?: unknown } | null
      if (!data || typeof data !== 'object' || !('__gameslop_save_set' in data)) return
      writeGameSave(game.id, data.__gameslop_save_set)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [persist, game.id, game.source_type])

  const common = {
    className: 'game-frame',
    title: `Playing: ${title}`,
    sandbox,
    allow: GAME_ALLOW,
    referrerPolicy: 'no-referrer' as const,
    loading: (eager ? 'eager' : 'lazy') as 'eager' | 'lazy',
    ref: setFrame,
    style,
  }

  if (game.source_type === 'url' && game.external_url) {
    return <iframe {...common} src={game.external_url} />
  }
  if (srcDoc !== undefined) {
    return <iframe {...common} srcDoc={srcDoc} />
  }
  return (
    <div className="game-frame game-frame--broken">
      <p>This game has no playable content.</p>
    </div>
  )
}

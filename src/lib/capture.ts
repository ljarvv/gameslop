import { GAME_SANDBOX, buildCaptureDoc } from './sandbox'
import { dataUrlToBlob } from './games'

/**
 * Run a CODE game ONCE in a hidden, sandboxed iframe and capture its first
 * non-blank painted frame as a webp Blob — for the static thumbnail. The feed
 * never does this; capture happens off the feed (at serve / in a backfill), one
 * game at a time, then the still is stored and the game never runs in a feed
 * again.
 *
 * Returns null when the game can't be captured: no canvas, a tainted canvas, it
 * stays blank/black, or it times out. URL (cross-origin) games are not capturable
 * here at all (the browser blocks pixel read-back), so callers should skip them
 * and fall back to the placeholder.
 *
 * NOTE: the hidden iframe runs on the shared main thread, so a heavy game briefly
 * janks the page WHILE capturing — that's a one-time cost behind an explicit
 * action (serve / backfill), not something the feed pays.
 */
export function captureGameCover(
  code: string,
  opts: { settleMs?: number; timeoutMs?: number; maxTries?: number } = {},
): Promise<Blob | null> {
  // Let the game's intro motion settle before the FIRST grab — the literal first
  // frame is often mid-animation (a ball dropping, a sweep, a title wipe) and
  // makes a poor thumbnail. After this, we still retry if the frame is blank.
  const settleMs = opts.settleMs ?? 900
  const timeoutMs = opts.timeoutMs ?? 6000
  const maxTries = opts.maxTries ?? 8

  return new Promise((resolve) => {
    const iframe = document.createElement('iframe')
    iframe.setAttribute('sandbox', GAME_SANDBOX) // allow-scripts only (opaque origin)
    iframe.setAttribute('aria-hidden', 'true')
    iframe.tabIndex = -1
    // MUST stay INSIDE the viewport. The sandbox is allow-scripts-only → an opaque
    // (cross-origin) origin, and browsers RENDER-THROTTLE off-screen cross-origin
    // iframes: their requestAnimationFrame stops firing, so the game paints frame 0
    // then never animates and every capture is the first frame. Keeping it on-screen
    // at a real size lets rAF run (the game animates through the settle window) while
    // staying imperceptible: 1% opacity, behind page content (z-index:-1), non-
    // interactive. Do NOT use opacity:0 / visibility:hidden / display:none / an
    // off-screen offset — each re-triggers the throttle.
    iframe.style.cssText =
      'position:fixed;left:0;top:0;width:800px;height:500px;border:0;opacity:0.01;pointer-events:none;z-index:-1'

    let settled = false
    let tries = 0
    let overall: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined

    const cleanup = () => {
      window.removeEventListener('message', onMsg)
      if (overall) clearTimeout(overall)
      if (retry) clearTimeout(retry)
      iframe.remove()
    }
    const finish = (blob: Blob | null) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(blob)
    }

    const ask = () => {
      if (settled) return
      tries += 1
      iframe.contentWindow?.postMessage({ __gameslop_capture: 1 }, '*')
    }

    const onMsg = (e: MessageEvent) => {
      if (e.source !== iframe.contentWindow) return
      const d = e.data as { __gameslop_thumb?: string | null; blank?: boolean } | null
      if (!d || !('__gameslop_thumb' in d)) return
      if (d.__gameslop_thumb) {
        dataUrlToBlob(d.__gameslop_thumb).then(finish, () => finish(null))
      } else if (d.blank && tries < maxTries) {
        retry = setTimeout(ask, 350) // not painted yet → wait and retry
      } else {
        finish(null) // no canvas / tainted / gave up while still blank
      }
    }

    window.addEventListener('message', onMsg)
    iframe.srcdoc = buildCaptureDoc(code)
    iframe.addEventListener('load', () => {
      retry = setTimeout(ask, settleMs) // boot + let intro motion settle, then grab
    })
    overall = setTimeout(() => finish(null), timeoutMs)
    document.body.appendChild(iframe)
  })
}

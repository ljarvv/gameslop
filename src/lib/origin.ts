// The public-facing origin for share / test / "play on mobile" links. On
// localhost (a desktop-only origin a phone can't reach) we point at production so
// QR codes are scannable from a phone; on the deployed site we use the live origin.
export const PUBLIC_ORIGIN =
  typeof window !== 'undefined' && !/^(localhost|127\.|0\.0\.0\.0)/.test(window.location.hostname)
    ? window.location.origin
    : 'https://gameslop.io'

/** Full public URL to play a game by slug (the link that becomes public on Serve). */
export function gameUrl(slug: string): string {
  return `${PUBLIC_ORIGIN}/g/${slug}`
}

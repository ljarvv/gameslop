/** Turn a title into a URL-safe slug base (no uniqueness suffix).
 *
 * Capped at 47 chars so the full slug — `<base>-<12-char suffix>` from makeSlug — stays within
 * the DB CHECK `^[a-z0-9-]{3,60}$` (47 + 1 dash + 12 = 60). We slice BEFORE the final trim so a
 * cut that lands on a `-` doesn't leave a trailing dash. */
export function slugifyBase(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '') // trim leading dashes
    .slice(0, 47) // leave room for `-` + the 12-char random suffix (≤ 60 total)
    .replace(/-+$/, '') // trim any trailing dash (incl. one created by the slice)
  return base.length >= 3 ? base : `${base || 'game'}-slop`
}

/** A short random suffix so slugs stay unique without a round-trip.
 *
 * For drafts/unlisted games the slug doubles as the SECRET capability that gates
 * link-only access (get_game_by_slug returns any non-removed game by exact slug,
 * with no owner check), so the suffix must be genuinely unguessable. Use a CSPRNG
 * (crypto.getRandomValues), never Math.random(): 12 chars over a 32-symbol
 * alphabet ≈ 60 bits of entropy. Stays within the slug CHECK `^[a-z0-9-]{3,60}$`. */
export function randomSuffix(): string {
  // Crockford-style base32 (drops i/l/o/u to avoid look-alikes); all chars are [a-z0-9].
  const alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += alphabet[b & 31]
  return out
}

export function makeSlug(title: string): string {
  return `${slugifyBase(title)}-${randomSuffix()}`
}

/**
 * Strip a wrapping markdown code fence that LLMs often include, e.g.
 * ```html\n<!doctype html>...\n``` → <!doctype html>...
 * Removes a leading ``` (with optional language) and a trailing ```.
 */
export function stripCodeFence(input: string): string {
  let s = input.trim()
  s = s.replace(/^```[^\n]*\n/, '') // opening fence line: ``` or ```html
  s = s.replace(/\n?```\s*$/, '') // closing fence
  return s.trim()
}

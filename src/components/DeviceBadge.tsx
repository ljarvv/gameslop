import { isMobileFriendly, mobileVerdict, type DeviceOpt } from '../lib/player'

/**
 * "📱 Mobile friendly" chip. Renders only for games that claim to work on a
 * phone — desktop-only games get no badge (absence is the signal). `full` adds
 * the label text.
 *
 * Colour is driven by the community mobile poll (works/broken counts):
 *   • grey  — below the vote threshold / no reports yet (unverified)
 *   • green — community confirms it works
 *   • amber + ⚠ — community disputes the claim
 *
 * With `onClick` (game page) it's a button that opens the interactive poll
 * popup. Without (feed cards) it's a read-only chip that, on hover, shows a
 * small visual preview of the green/red vote split — nothing to click.
 */
export function DeviceBadge({
  device,
  full = false,
  className = '',
  works = 0,
  broken = 0,
  onClick,
}: {
  device: DeviceOpt | null
  full?: boolean
  className?: string
  /** Community mobile-poll tally — drives the badge colour + hover preview. */
  works?: number
  broken?: number
  onClick?: () => void
}) {
  if (!isMobileFriendly(device)) return null

  const { total, worksRate, verdict } = mobileVerdict(works, broken)
  const disputed = verdict === 'disputed'
  const verdictClass =
    verdict === 'disputed'
      ? 'device-badge--disputed'
      : verdict === 'confirmed'
        ? 'device-badge--confirmed'
        : ''
  const cls = `${verdictClass} ${className}`.trim()

  const inner = (
    <>
      <span className="device-badge__icon" aria-hidden="true">
        {disputed ? '⚠' : '📱'}
      </span>
      {full && <span className="device-badge__text">Mobile friendly</span>}
    </>
  )

  // Clickable variant (game page) → opens the interactive poll popup. No hover
  // preview here; the popup is the full experience.
  if (onClick) {
    return (
      <button
        type="button"
        className={`device-badge device-badge--btn ${cls}`.trim()}
        onClick={onClick}
        title={
          disputed
            ? 'Players report this may not work on mobile — tap to check'
            : 'How does it run on mobile? — tap to test & vote'
        }
      >
        {inner}
      </button>
    )
  }

  // Read-only variant (feed cards). On hover, a small visual bubble previews the
  // community verdict (green works / red nope). Shown only once there are votes.
  const pct = total > 0 ? Math.round(worksRate * 100) : 0
  return (
    <span
      className={`device-badge ${cls}`.trim()}
      title={total === 0 ? 'Mobile friendly — no mobile reports yet' : undefined}
    >
      {inner}
      {total > 0 && (
        <span
          className="device-badge__preview"
          role="img"
          aria-label={`Mobile: ${pct}% of ${total} ${total === 1 ? 'vote says' : 'votes say'} it works`}
        >
          <span className="device-badge__preview-bar">
            {works > 0 && <span className="dp-yes" style={{ flexGrow: works }} />}
            {broken > 0 && <span className="dp-no" style={{ flexGrow: broken }} />}
          </span>
          <span className="device-badge__preview-label mono">
            {works} works · {broken} nope
          </span>
        </span>
      )}
    </span>
  )
}

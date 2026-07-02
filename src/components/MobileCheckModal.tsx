import { QRCodeSVG } from 'qrcode.react'
import { Modal } from './Modal'
import { mobileVerdict } from '../lib/player'

/**
 * The "Does it actually work on mobile?" popup — the flagship community-signal
 * surface. Scan the QR to test the game on a phone, then vote works / doesn't.
 * The live green/red consensus bar is the MAIN signal for whether the game's
 * self-declared "📱 Mobile friendly" badge is true; once enough people have
 * voted and too few confirm it works, a soft "disputed" warning appears (it
 * never auto-removes the badge — that's the creator's, or an admin's, call).
 */
export function MobileCheckModal({
  url,
  title,
  claim,
  works,
  broken,
  userVote,
  onVote,
  onClose,
}: {
  url: string
  title: string
  /** Whether the game currently claims to be mobile-friendly. */
  claim: boolean
  works: number
  broken: number
  /** The viewer's own vote: true=works, false=broken, null=hasn't voted. */
  userVote: boolean | null
  /** Cast/toggle a vote (null retracts). Caller gates login. */
  onVote: (next: boolean | null) => void
  onClose: () => void
}) {
  const { total, worksRate, verdict } = mobileVerdict(works, broken)
  const pct = total > 0 ? Math.round(worksRate * 100) : 0

  return (
    <Modal onClose={onClose} label="Does this game work on mobile?" className="mobile-check">
      <h2 className="mobile-check__title">Does it work on mobile?</h2>
      <p className="mobile-check__sub">
        Scan to open <strong>{title}</strong> on your phone, give it a real go — then tell everyone
        how it went.
      </p>

      <div className="mobile-check__qr">
        <QRCodeSVG value={url} size={150} level="M" marginSize={2} />
      </div>

      {total > 0 ? (
        <div className="mc-tally">
          <div
            className="mc-bar"
            role="img"
            aria-label={`${pct}% of ${total} players say it works on mobile`}
          >
            {works > 0 && <div className="mc-bar__yes" style={{ flexGrow: works }} />}
            {broken > 0 && <div className="mc-bar__no" style={{ flexGrow: broken }} />}
          </div>
          <div className="mc-tally__legend mono">
            <span className="mc-tally__yes">{works} works</span>
            <span className="mc-tally__total">
              {pct}% · {total} {total === 1 ? 'vote' : 'votes'}
            </span>
            <span className="mc-tally__no">{broken} nope</span>
          </div>
        </div>
      ) : (
        <p className="mc-empty mono">No mobile reports yet — be the first to test it.</p>
      )}

      {verdict === 'disputed' && (
        <div className="mc-warning" role="alert">
          ⚠ Players report this doesn’t work well on mobile.
        </div>
      )}

      <div className="mc-vote" role="group" aria-label="Vote whether it works on mobile">
        <button
          type="button"
          className={`mc-vote__btn mc-vote__btn--yes ${userVote === true ? 'is-on' : ''}`}
          aria-pressed={userVote === true}
          onClick={() => onVote(userVote === true ? null : true)}
        >
          <span className="mc-vote__icon" aria-hidden="true">
            ✓
          </span>
          It works
        </button>
        <button
          type="button"
          className={`mc-vote__btn mc-vote__btn--no ${userVote === false ? 'is-on' : ''}`}
          aria-pressed={userVote === false}
          onClick={() => onVote(userVote === false ? null : false)}
        >
          <span className="mc-vote__icon" aria-hidden="true">
            ✕
          </span>
          Nope
        </button>
      </div>

      <p className="mc-claim mono">
        Creator says: {claim ? '📱 mobile friendly' : '🖥 desktop only'}
        {total > 0 && ` · players: ${pct}% say it works`}
      </p>
    </Modal>
  )
}

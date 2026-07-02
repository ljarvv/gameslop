import { useEffect, useRef, useState } from 'react'
import { compactNumber } from '../lib/format'

// Crisp same-weight icons (one stroke family) so the reaction row reads as a
// designed set, not borrowed Unicode. Each is grey at rest and fills with its
// brand colour on activation — the heart's behaviour, applied to all of them.
const TRI_UP = (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 6.5 19 18 5 18Z" fill="currentColor" stroke="currentColor" strokeWidth={2.6} strokeLinejoin="round" />
  </svg>
)
const TRI_DOWN = (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 17.5 5 6 19 6Z" fill="currentColor" stroke="currentColor" strokeWidth={2.6} strokeLinejoin="round" />
  </svg>
)
// One even-odd path: the eye sockets + nose are subpaths, so when the body
// fills (is-cursed) they punch through as transparent holes over any surface.
// Bigger, bolder cranium with large round eye sockets (the old ones were pinholes)
// and a small nose. fillRule:evenodd punches the eyes + nose through as clean holes
// when the skull fills solid purple on cast.
const SKULL = (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
    <path
      className="skull-path"
      fillRule="evenodd"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      strokeLinecap="round"
      d="M12 2.6c-4.4 0-7.5 3.1-7.5 7.3 0 2.1.9 3.7 2 4.8.4.4.6.9.6 1.5v1.1c0 .9.7 1.6 1.6 1.6h6.6c.9 0 1.6-.7 1.6-1.6v-1.1c0-.6.2-1.1.6-1.5 1.1-1.1 2-2.7 2-4.8 0-4.2-3.1-7.3-7.5-7.3z M9 7.5a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z M15 7.5a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6z M12 14.9l-1.2-2.1h2.4z"
    />
  </svg>
)

// Re-fire a CSS animation on demand: bump a counter and use it as a React key
// so the element remounts and the keyframe replays cleanly from the start.
// Starts at 0 (no key change yet) so nothing animates on first mount.
function useReplay(): [number, () => void] {
  const [n, setN] = useState(0)
  return [n, () => setN((x) => x + 1)]
}

// Pop a number whenever its value changes (but not on first mount) so a
// changing tally feels reactive instead of silently ticking over.
function useBumpOnChange(value: number): number {
  const [tick, setTick] = useState(0)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setTick((t) => t + 1)
  }, [value])
  return tick
}

// Bare triangles (no pill, no boxes): grey at rest, the active arrow fills its
// colour and the score tints to match. Upvote = a springy hop that flings green
// slop UP; downvote = a heavy thud that drools red slop DOWN. Flourishes fire
// only on activation (not when you un-vote); the score pops on any change.
export function VoteControl({
  score,
  userVote,
  onVote,
  showDownvote = true,
}: {
  score: number
  userVote: -1 | 0 | 1
  onVote: (dir: -1 | 1) => void
  /** Hide the downvote arrow (feed cards: you can only LOVE a game from the feed;
   *  downvoting lives on the game page, where you've actually played). */
  showDownvote?: boolean
}) {
  const [upTick, bumpUp] = useReplay()
  const [downTick, bumpDown] = useReplay()
  const scoreTick = useBumpOnChange(score)

  const scoreState = userVote === 1 ? 'is-up' : userVote === -1 ? 'is-down' : ''

  return (
    <div className="vote-group" role="group" aria-label="Vote">
      <button
        type="button"
        className={`vote-btn up ${userVote === 1 ? 'is-active' : ''}`}
        aria-pressed={userVote === 1}
        aria-label="Upvote"
        onClick={() => {
          if (userVote !== 1) bumpUp()
          onVote(1)
        }}
      >
        <span key={upTick} className="react-glyph">
          <span className={`glyph${upTick > 0 ? ' anim-hop' : ''}`} aria-hidden="true">
            {TRI_UP}
          </span>
          <span className={`slop slop--up${upTick > 0 ? ' anim' : ''}`} aria-hidden="true" />
          <span className={`slop slop--up slop--2${upTick > 0 ? ' anim' : ''}`} aria-hidden="true" />
        </span>
      </button>

      <span key={scoreTick} className={`vote-score mono ${scoreState}${scoreTick > 0 ? ' anim-bump' : ''}`}>
        {compactNumber(score)}
      </span>

      {showDownvote && (
        <button
          type="button"
          className={`vote-btn down ${userVote === -1 ? 'is-active' : ''}`}
          aria-pressed={userVote === -1}
          aria-label="Downvote"
          onClick={() => {
            if (userVote !== -1) bumpDown()
            onVote(-1)
          }}
        >
          <span key={downTick} className="react-glyph">
            <span className={`glyph${downTick > 0 ? ' anim-thud' : ''}`} aria-hidden="true">
              {TRI_DOWN}
            </span>
            <span className={`slop slop--down${downTick > 0 ? ' anim' : ''}`} aria-hidden="true" />
            <span className={`slop slop--down slop--2${downTick > 0 ? ' anim' : ''}`} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  )
}

// Cursing a game toggles like the favorite star: a bare skull, grey at rest, that
// fills solid purple when you cast the curse (the count tints with it). The
// skull shudders (a hexed wobble) on cast and the count pops on change.
export function CursedButton({
  count,
  active,
  onClick,
  label,
  className,
}: {
  count: number
  active: boolean
  onClick: () => void
  label?: string
  className?: string
}) {
  const [hexTick, bumpHex] = useReplay()
  const countTick = useBumpOnChange(count)
  return (
    <button
      type="button"
      className={`react-toggle ${className ?? ''} ${active ? 'is-cursed' : ''}`}
      aria-pressed={active}
      aria-label={label ? undefined : active ? 'Cursed' : 'Curse this game'}
      onClick={() => {
        if (!active) bumpHex()
        onClick()
      }}
    >
      <span key={`hex${hexTick}`} className="react-glyph" aria-hidden="true">
        <span className={`glyph${hexTick > 0 ? ' anim-hex' : ''}`}>{SKULL}</span>
        <span className={`curse-aura${hexTick > 0 ? ' anim' : ''}`} />
      </span>
      {label ? <span className="react-toggle__label">{label}</span> : null}
      <span key={`n${countTick}`} className={`mono${countTick > 0 ? ' anim-bump' : ''}`}>
        {compactNumber(count)}
      </span>
    </button>
  )
}

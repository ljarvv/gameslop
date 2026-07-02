// The GameSlop wordmark — cream "Game" + green "Slop" with a slime drip melting off the tail.
// Reused by the site header and the Studio sidebar. Purely typographic (the brand display font)
// so it scales with the inherited font-size; the drip is a small fixed-aspect SVG in em units,
// right-tucked under the "op" and colored by currentColor (inherits the green from .gs-wm-slop).
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`gs-wm ${className}`.trim()} aria-label="GameSlop">
      <span className="gs-wm-game">Game</span>
      <span className="gs-wm-slop">
        Slop
        <svg className="gs-wm-drip" viewBox="0 0 20 20" aria-hidden="true">
          <path fill="currentColor" d="M0 0 H20 V6 H0 Z" />
          <circle fill="currentColor" cx="4" cy="7" r="3.5" />
          <circle fill="currentColor" cx="10" cy="8" r="4" />
          <circle fill="currentColor" cx="16" cy="7" r="3.5" />
          <circle fill="currentColor" cx="13" cy="13" r="3.3" />
          <circle fill="currentColor" cx="13" cy="16.2" r="2.3" />
          <circle fill="currentColor" cx="6" cy="16" r="1.8" />
        </svg>
      </span>
    </span>
  )
}

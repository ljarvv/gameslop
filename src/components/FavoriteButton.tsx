/**
 * The ★ "favorite" toggle — a personal save, NOT a public counter. A greyed-out
 * star outline; clicking fills it gold and adds the game to the user's
 * "Favorited slop" on their profile. No count — that's the vote's job; favoriting
 * is yours. (A star, not a heart: a heart reads as a public "like" and competes
 * with the vote; a star reads as "save this for me," keeping the signals clean.)
 */
export function FavoriteButton({
  favorited,
  onClick,
  label,
}: {
  favorited: boolean
  onClick: () => void
  label?: string
}) {
  return (
    <button
      type="button"
      className={`favorite-btn ${favorited ? 'is-favorited' : ''}`}
      onClick={onClick}
      aria-pressed={favorited}
      aria-label={favorited ? 'Favorited — saved to your profile' : 'Favorite this game — save to your profile'}
      title={favorited ? 'Favorited — in your Favorited slop' : 'Favorite it — save to your Favorited slop'}
    >
      <svg className="favorite-btn__star" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
      </svg>
      {label && <span className="favorite-btn__label">{favorited ? 'Favorited' : label}</span>}
    </button>
  )
}

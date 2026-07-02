import { GENRES, MAX_GENRES } from '../lib/genres'

interface GenrePickerProps {
  /** Selected genre slugs, in pick order (first = primary). */
  value: string[]
  onChange: (next: string[]) => void
}

/** Chip multi-select over the controlled genre vocabulary. Toggling preserves
 *  pick order (so the first selected stays the primary) and caps at MAX_GENRES. */
export function GenrePicker({ value, onChange }: GenrePickerProps) {
  const toggle = (slug: string) => {
    if (value.includes(slug)) {
      onChange(value.filter((s) => s !== slug))
    } else if (value.length < MAX_GENRES) {
      onChange([...value, slug])
    }
  }

  return (
    <div className="genre-picker" role="group" aria-label="Genres">
      {GENRES.map((g) => {
        const selected = value.includes(g.slug)
        const atCap = !selected && value.length >= MAX_GENRES
        return (
          <button
            type="button"
            key={g.slug}
            className={`genre-chip ${selected ? 'is-selected' : ''}`}
            aria-pressed={selected}
            disabled={atCap}
            title={atCap ? `Up to ${MAX_GENRES} genres` : g.blurb}
            onClick={() => toggle(g.slug)}
          >
            {g.name}
          </button>
        )
      })}
    </div>
  )
}

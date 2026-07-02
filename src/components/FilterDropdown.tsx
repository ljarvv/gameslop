import { useEffect, useRef, useState } from 'react'

export interface DropdownOption<T extends string> {
  value: T
  label: string
}

/** Compact Reddit-style dropdown: a button that opens a small popup list. */
export function FilterDropdown<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: DropdownOption<T>[]
  onChange: (v: T) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onEsc)
    }
  }, [open])

  const current = options.find((o) => o.value === value)

  return (
    <div className="filter-dd" ref={ref}>
      <button
        type="button"
        className="filter-dd__button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="filter-dd__label">{label}</span>
        <span className="filter-dd__value">{current?.label ?? value}</span>
        <span className="filter-dd__caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <ul className="filter-dd__menu" role="listbox">
          {options.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={o.value === value ? 'is-active' : ''}
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                }}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

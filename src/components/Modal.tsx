import { useEffect, type ReactNode } from 'react'

/**
 * Shared popup shell — the one frame every modal on the site uses, so they all
 * look and behave consistently (and new ones are cheap). It owns the *behaviour*:
 * the dimmed overlay, click-outside-to-close, Escape-to-close, body scroll-lock,
 * the entrance animation, and the × button. The visual card styling stays in the
 * caller's container class (`className`) — e.g. `mobile-check`, `auth-modal` —
 * so each popup keeps its own size/look while sharing the chrome. On phones the
 * shell drops to a slide-up bottom sheet (see `.modal-overlay` in index.css).
 */
export function Modal({
  onClose,
  label,
  className = '',
  children,
}: {
  onClose: () => void
  label: string
  /** The caller's visual container class (size + skin live there). */
  className?: string
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('modal-open')
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.classList.remove('modal-open')
    }
  }, [onClose])

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={className} role="dialog" aria-modal="true" aria-label={label}>
        <button type="button" className="auth-modal__close" onClick={onClose} aria-label="Close">
          ×
        </button>
        {children}
      </div>
    </div>
  )
}

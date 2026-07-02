import { useEffect, useMemo, useState } from 'react'
import { Slopling } from './Slopling'
import { sloplingRarityLabel, sloplingTier, type Slopling as SloplingDef } from '../lib/sloplings'

/**
 * The slopling pen popup — the parallel to AchievementsModal. A `list` view (grid of
 * unlocked + locked sloplings, with a "feature" pick = the pin analog) and a `detail`
 * view (inspect one, "← back to sloplings"). `focusCode` opens straight to a detail
 * (a clicked slopling). Reuses the achievements-modal chrome + rarity halo classes so
 * the two read as one family. STUB content (see lib/sloplings.ts).
 */
type View = { mode: 'list' } | { mode: 'detail'; code: string }

export function SloplingModal({
  catalog,
  featuredCode,
  isOwn,
  onFeature,
  onClose,
  focusCode,
}: {
  catalog: SloplingDef[]
  featuredCode: string | null
  isOwn: boolean
  onFeature: (code: string) => void
  onClose: () => void
  /** Open straight to one slopling's detail (e.g. the clicked pen slopling). */
  focusCode?: string
}) {
  const byCode = useMemo(() => new Map(catalog.map((s) => [s.code, s])), [catalog])
  const focus = focusCode ? byCode.get(focusCode) : undefined
  const [view, setView] = useState<View>(() =>
    focus ? { mode: 'detail', code: focus.code } : { mode: 'list' },
  )

  // Lock background scroll while open (the shared Modal does this; we mirror it).
  useEffect(() => {
    document.body.classList.add('modal-open')
    return () => document.body.classList.remove('modal-open')
  }, [])

  // Escape backs out of a detail first, then closes (mirrors AchievementsModal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (view.mode === 'detail') setView({ mode: 'list' })
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, onClose])

  const unlocked = catalog.filter((s) => s.unlocked).length
  const total = catalog.length
  const pct = total ? Math.round((unlocked / total) * 100) : 0
  const detail = view.mode === 'detail' ? byCode.get(view.code) : undefined

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ach-modal" role="dialog" aria-modal="true" aria-label="Sloplings">
        <button type="button" className="auth-modal__close" onClick={onClose} aria-label="Close">
          ×
        </button>

        {detail ? (
          <SloplingDetail
            s={detail}
            featured={featuredCode === detail.code}
            isOwn={isOwn}
            onFeature={onFeature}
            onBack={() => setView({ mode: 'list' })}
          />
        ) : (
          <>
            <h2>Sloplings</h2>

            <div className="ach-overview">
              <div className="ach-overview__top">
                <div className="ach-overview__count">
                  {unlocked}
                  <span className="ach-overview__total"> / {total}</span>
                  <span className="ach-overview__word mono"> unlocked</span>
                </div>
                <div className="ach-overview__pct">{pct}%</div>
              </div>
              <div className="ach-bar ach-bar--lg" aria-hidden="true">
                <span className="ach-bar__fill" style={{ width: `${pct}%` }} />
              </div>
            </div>

            {isOwn && (
              <p className="ach-modal__hint">
                Feature one in your pen — it’s the slopling shown on your profile.
              </p>
            )}

            <div className="slop-grid">
              {catalog.map((s) => {
                const featured = featuredCode === s.code
                return (
                  <button
                    key={s.code}
                    type="button"
                    className={`slop-card slop-t${sloplingTier(s)}${
                      s.unlocked ? ' is-unlocked' : ' is-locked'
                    }${featured ? ' is-featured' : ''}`}
                    onClick={() => setView({ mode: 'detail', code: s.code })}
                    aria-label={`${s.unlocked ? s.name : 'Locked slopling'}${
                      featured ? ', featured' : ''
                    } — details`}
                  >
                    <span className="slop-card__art">
                      <span className="slop-card__halo" aria-hidden="true" />
                      {s.unlocked ? (
                        <Slopling pose={s.spriteKey ?? 'idle'} size={62} />
                      ) : (
                        <span className="slop-card__lock" aria-hidden="true">
                          ?
                        </span>
                      )}
                    </span>
                    <span className="slop-card__name">{s.unlocked ? s.name : '???'}</span>
                    <span className="slop-card__rarity mono">{sloplingRarityLabel(s)}</span>
                    {featured && <span className="slop-card__badge mono">★ Featured</span>}
                  </button>
                )
              })}
            </div>

            <p className="slop-foot mono">
              More sloplings on the way — unlocked as you earn achievements.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

// --- Per-slopling detail "page" within the modal (mirrors AchievementDetail) ---
function SloplingDetail({
  s,
  featured,
  isOwn,
  onFeature,
  onBack,
}: {
  s: SloplingDef
  featured: boolean
  isOwn: boolean
  onFeature: (code: string) => void
  onBack: () => void
}) {
  return (
    <div
      className={`ach-detail slop-detail ach-detail--t${sloplingTier(s)} slop-t${sloplingTier(s)} ${
        s.unlocked ? 'is-earned' : 'is-locked'
      }`}
    >
      <button type="button" className="ach-detail__back" onClick={onBack}>
        ← back to sloplings
      </button>

      <div className="slop-detail__art" aria-hidden="true">
        <span className="slop-detail__halo" />
        {s.unlocked ? (
          <Slopling pose={s.spriteKey ?? 'idle'} size={120} />
        ) : (
          <span className="slop-detail__lock">?</span>
        )}
      </div>

      <div className="ach-detail__rarity mono">{sloplingRarityLabel(s)} slopling</div>
      <h2 className="ach-detail__name">{s.unlocked ? s.name : '???'}</h2>
      <p className="ach-detail__flavor">{s.flavor}</p>

      {s.unlocked ? (
        <>
          <div className="ach-detail__status">✓ Unlocked</div>
          {isOwn && (
            <button
              type="button"
              className={`ach-pin ach-detail__pin ${featured ? 'is-pinned' : ''}`}
              onClick={() => {
                if (!featured) onFeature(s.code)
              }}
              aria-pressed={featured}
            >
              {featured ? '★ Featured in your pen' : '★ Feature in your pen'}
            </button>
          )}
        </>
      ) : (
        <div className="ach-detail__status">🔒 {s.unlockHint || 'Coming soon'}</div>
      )}
    </div>
  )
}

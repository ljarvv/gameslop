import { useEffect, useMemo, useState } from 'react'
import type { Achievement, UserAchievement, UserMetrics } from '../lib/types'
import {
  MAX_PINNED,
  RARITY_LABELS,
  TRACKS,
  emojiFor,
  haloTier,
  progressFraction,
  progressLabel,
  rarityLabel,
} from '../lib/creators'

// Flat lookup of category meta (label/emoji) for the detail header.
const CAT_BY_KEY = new Map(TRACKS.flatMap((t) => t.categories).map((c) => [c.key, c]))

type View = { mode: 'list' } | { mode: 'detail'; code: string }

export function AchievementsModal({
  achievements,
  metrics,
  earnedById,
  handle,
  isOwn,
  pinnedCount,
  pinBusy,
  pinError,
  onTogglePin,
  onClose,
  focusCode,
}: {
  achievements: Achievement[]
  metrics: UserMetrics
  earnedById: Map<string, UserAchievement>
  handle: string
  isOwn: boolean
  pinnedCount: number
  pinBusy: string | null
  pinError: string | null
  onTogglePin: (code: string, next: boolean) => void
  onClose: () => void
  /** Open straight to one achievement's detail page (e.g. a clicked trophy). */
  focusCode?: string
}) {
  const byCode = useMemo(() => new Map(achievements.map((a) => [a.code, a])), [achievements])
  const focusAch = focusCode ? byCode.get(focusCode) : undefined
  const [view, setView] = useState<View>(() =>
    focusAch ? { mode: 'detail', code: focusAch.code } : { mode: 'list' },
  )
  const [track, setTrack] = useState<'creator' | 'player'>(focusAch?.audience ?? 'creator')

  // Lock background scroll while open (parity with the shared Modal shell).
  useEffect(() => {
    document.body.classList.add('modal-open')
    return () => document.body.classList.remove('modal-open')
  }, [])

  // Escape backs out of a detail page first, then closes the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (view.mode === 'detail') setView({ mode: 'list' })
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, onClose])

  // achievements grouped by category, each sorted up its ladder.
  const byCategory = useMemo(() => {
    const map = new Map<string, Achievement[]>()
    for (const a of achievements) {
      const arr = map.get(a.category) ?? []
      arr.push(a)
      map.set(a.category, arr)
    }
    for (const arr of map.values()) arr.sort((a, b) => a.tier - b.tier)
    return map
  }, [achievements])

  const earnedCount = achievements.filter((a) => earnedById.has(a.id)).length
  const activeTrack = TRACKS.find((t) => t.key === track) ?? TRACKS[0]
  const detailAch = view.mode === 'detail' ? byCode.get(view.code) : undefined

  const total = achievements.length
  const pct = total ? Math.round((earnedCount / total) * 100) : 0

  // Earned counts by rarity tier [common, rare, epic, legendary, mythic].
  const rarityCounts = useMemo(() => {
    const c = [0, 0, 0, 0, 0]
    for (const a of achievements) if (earnedById.has(a.id)) c[haloTier(a)] += 1
    return c
  }, [achievements, earnedById])

  // Locked achievements with the most progress — the "almost there" pull.
  const closest = useMemo(
    () =>
      achievements
        .filter((a) => !earnedById.has(a.id))
        .map((a) => ({ ach: a, frac: progressFraction(metrics, a) }))
        .filter((x) => x.frac > 0 && x.frac < 1)
        .sort((x, y) => y.frac - x.frac)
        .slice(0, 3),
    [achievements, earnedById, metrics],
  )

  // Most recently unlocked.
  const recent = useMemo(
    () =>
      achievements
        .filter((a) => earnedById.has(a.id))
        .map((a) => ({ ach: a, at: earnedById.get(a.id)?.earned_at ?? '' }))
        .sort((x, y) => (x.at < y.at ? 1 : -1))
        .slice(0, 3),
    [achievements, earnedById],
  )

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ach-modal" role="dialog" aria-modal="true" aria-label="Achievements">
        <button type="button" className="auth-modal__close" onClick={onClose} aria-label="Close">
          ×
        </button>

        {detailAch ? (
          <AchievementDetail
            ach={detailAch}
            earned={earnedById.get(detailAch.id) ?? null}
            metrics={metrics}
            isOwn={isOwn}
            pinnedCount={pinnedCount}
            pinBusy={pinBusy}
            onTogglePin={onTogglePin}
            onBack={() => setView({ mode: 'list' })}
          />
        ) : (
          <>
            <h2>Achievements</h2>

            <div className="ach-overview">
              <div className="ach-overview__top">
                <div className="ach-overview__count">
                  {earnedCount}
                  <span className="ach-overview__total"> / {total}</span>
                  <span className="ach-overview__word mono">
                    {isOwn ? ' unlocked' : ` · @${handle}`}
                  </span>
                </div>
                <div className="ach-overview__pct">{pct}%</div>
              </div>
              <div className="ach-bar ach-bar--lg" aria-hidden="true">
                <span className="ach-bar__fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="ach-rarity">
                {[4, 3, 2, 1, 0].map((tier) => (
                  <span key={tier} className={`ach-rarity__chip ach-rarity__chip--t${tier}`}>
                    <span className="ach-rarity__dot" aria-hidden="true" />
                    {rarityCounts[tier]} {RARITY_LABELS[tier]}
                  </span>
                ))}
              </div>
            </div>

            {isOwn && (
              <p className="ach-modal__hint">
                Pin up to {MAX_PINNED} to your case · {pinnedCount}/{MAX_PINNED} pinned
                {pinError && <span className="ach-modal__pin-error"> — {pinError}</span>}
              </p>
            )}

            {closest.length > 0 && (
              <section className="ach-spotlight">
                <h3 className="ach-spotlight__head">🔥 Closest to unlocking</h3>
                <div className="ach-spotlight__grid">
                  {closest.map(({ ach, frac }) => (
                    <SpotlightItem
                      key={ach.id}
                      ach={ach}
                      frac={frac}
                      earned={false}
                      onOpen={() => setView({ mode: 'detail', code: ach.code })}
                    />
                  ))}
                </div>
              </section>
            )}

            {recent.length > 0 && (
              <section className="ach-spotlight">
                <h3 className="ach-spotlight__head">✨ Recently unlocked</h3>
                <div className="ach-spotlight__grid">
                  {recent.map(({ ach }) => (
                    <SpotlightItem
                      key={ach.id}
                      ach={ach}
                      frac={1}
                      earned
                      onOpen={() => setView({ mode: 'detail', code: ach.code })}
                    />
                  ))}
                </div>
              </section>
            )}

            <div className="ach-tabs" role="tablist">
              {TRACKS.map((t) => {
                const codes = achievements.filter((a) => a.audience === t.key)
                const got = codes.filter((a) => earnedById.has(a.id)).length
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={track === t.key}
                    className={`ach-tab ${track === t.key ? 'is-active' : ''}`}
                    onClick={() => setTrack(t.key)}
                  >
                    {t.label}
                    <span className="ach-tab__count mono">
                      {got}/{codes.length}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="ach-tabs__blurb">{activeTrack.blurb}</p>

            {activeTrack.categories.map((cat) => {
              const rows = byCategory.get(cat.key) ?? []
              if (rows.length === 0) return null
              const got = rows.filter((a) => earnedById.has(a.id)).length
              return (
                <section className="ach-cat" key={cat.key}>
                  <h3 className="ach-cat__head">
                    <span className="ach-cat__emoji" aria-hidden="true">
                      {cat.emoji}
                    </span>
                    {cat.label}
                    <span className="ach-cat__count mono">
                      {got}/{rows.length}
                    </span>
                  </h3>
                  <ul className="ach-list">
                    {rows.map((ach) => {
                      const earned = earnedById.get(ach.id) ?? null
                      const frac = earned ? 1 : progressFraction(metrics, ach)
                      const pinned = earned?.pinned ?? false
                      const canPin = isOwn && !!earned
                      const pinDisabled =
                        pinBusy === ach.code || (!pinned && pinnedCount >= MAX_PINNED)
                      return (
                        <li key={ach.id} className={`ach-row ${earned ? 'is-earned' : 'is-locked'}`}>
                          <button
                            type="button"
                            className="ach-row__open"
                            onClick={() => setView({ mode: 'detail', code: ach.code })}
                            aria-label={`${ach.name} — details`}
                          >
                            <span className="ach-row__medal" aria-hidden="true">
                              {emojiFor(ach.code)}
                            </span>
                            <div className="ach-row__body">
                              <div className="ach-row__head">
                                <span className="ach-row__name">{ach.name}</span>
                                {earned ? (
                                  <span className="ach-row__earned">unlocked</span>
                                ) : (
                                  <span className="ach-row__pct mono">
                                    {Math.round(frac * 100)}%
                                  </span>
                                )}
                              </div>
                              <p className="ach-row__desc">{ach.description}</p>
                              <div className="ach-bar" aria-hidden="true">
                                <span
                                  className="ach-bar__fill"
                                  style={{ width: `${frac * 100}%` }}
                                />
                              </div>
                              <div className="ach-row__foot mono">
                                {progressLabel(metrics, ach)}
                              </div>
                            </div>
                          </button>
                          {canPin && (
                            <button
                              type="button"
                              className={`ach-pin ${pinned ? 'is-pinned' : ''}`}
                              onClick={() => onTogglePin(ach.code, !pinned)}
                              disabled={pinDisabled}
                              title={
                                pinned
                                  ? 'Remove from trophy case'
                                  : pinnedCount >= MAX_PINNED
                                    ? `Case full (${MAX_PINNED})`
                                    : 'Pin to trophy case'
                              }
                              aria-pressed={pinned}
                            >
                              {pinned ? '📌 Pinned' : 'Pin'}
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}

// A compact, clickable card in the "Closest" / "Recently unlocked" strips.
function SpotlightItem({
  ach,
  frac,
  earned,
  onOpen,
}: {
  ach: Achievement
  frac: number
  earned: boolean
  onOpen: () => void
}) {
  return (
    <button type="button" className={`ach-spot ${earned ? 'is-earned' : ''}`} onClick={onOpen}>
      <span className="ach-spot__medal" aria-hidden="true">
        {emojiFor(ach.code)}
      </span>
      <span className="ach-spot__name">{ach.name}</span>
      {earned ? (
        <span className="ach-spot__done mono">✓ unlocked</span>
      ) : (
        <>
          <span className="ach-bar" aria-hidden="true">
            <span className="ach-bar__fill" style={{ width: `${frac * 100}%` }} />
          </span>
          <span className="ach-spot__pct mono">{Math.round(frac * 100)}%</span>
        </>
      )}
    </button>
  )
}

// --- Per-achievement detail "page" within the modal ---
function AchievementDetail({
  ach,
  earned,
  metrics,
  isOwn,
  pinnedCount,
  pinBusy,
  onTogglePin,
  onBack,
}: {
  ach: Achievement
  earned: UserAchievement | null
  metrics: UserMetrics
  isOwn: boolean
  pinnedCount: number
  pinBusy: string | null
  onTogglePin: (code: string, next: boolean) => void
  onBack: () => void
}) {
  const tier = haloTier(ach)
  const cat = CAT_BY_KEY.get(ach.category)
  const frac = earned ? 1 : progressFraction(metrics, ach)
  const pinned = earned?.pinned ?? false
  const canPin = isOwn && !!earned
  const pinDisabled = pinBusy === ach.code || (!pinned && pinnedCount >= MAX_PINNED)
  const unlocked = earned
    ? new Date(earned.earned_at).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null

  return (
    <div className={`ach-detail ach-detail--t${tier} ${earned ? 'is-earned' : 'is-locked'}`}>
      <button type="button" className="ach-detail__back" onClick={onBack}>
        ← back to achievements
      </button>

      <div className="ach-detail__medalwrap" aria-hidden="true">
        <span className="ach-detail__halo" />
        <span className="ach-detail__medal">{emojiFor(ach.code)}</span>
      </div>

      <div className="ach-detail__rarity mono">
        {rarityLabel(ach)}
        {cat ? ` · ${cat.label}` : ''}
      </div>
      <h2 className="ach-detail__name">{ach.name}</h2>
      {ach.description && <p className="ach-detail__flavor">{ach.description}</p>}

      {earned ? (
        <div className="ach-detail__status">✓ Unlocked{unlocked ? ` · ${unlocked}` : ''}</div>
      ) : (
        <div className="ach-detail__progress">
          <div className="ach-bar ach-bar--lg" aria-hidden="true">
            <span className="ach-bar__fill" style={{ width: `${frac * 100}%` }} />
          </div>
          <div className="ach-detail__progresslabel mono">
            {progressLabel(metrics, ach)} · {Math.round(frac * 100)}%
          </div>
        </div>
      )}

      {canPin && (
        <button
          type="button"
          className={`ach-pin ach-detail__pin ${pinned ? 'is-pinned' : ''}`}
          onClick={() => onTogglePin(ach.code, !pinned)}
          disabled={pinDisabled}
          aria-pressed={pinned}
        >
          {pinned
            ? '📌 Pinned to case'
            : pinnedCount >= MAX_PINNED
              ? `Case full (${MAX_PINNED})`
              : '📌 Pin to case'}
        </button>
      )}
    </div>
  )
}

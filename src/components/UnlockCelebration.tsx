import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Achievement } from '../lib/types'
import { emojiFor, haloTier, rarityLabel } from '../lib/creators'
import { sloplingRarityLabel, sloplingTier, type Slopling } from '../lib/sloplings'
import { Slopling as SloplingSprite } from './Slopling'

// One celebration card per unlock, stepped through one at a time. An item is either a
// freshly-unlocked SLOPLING (sprite medal) or a freshly-earned ACHIEVEMENT (emoji
// medal); the caller orders the list (sloplings first), and the stepper just walks it
// in order. Both reuse the same rarity-graded .celebrate-* card chrome.
export type CelebrationItem =
  | { kind: 'slopling'; slopling: Slopling }
  | { kind: 'achievement'; achievement: Achievement }

// Per-tier kicker line — escalates with rarity so a Common is a quiet "nice" and a
// Mythic is a moment. Index matches the 0–4 tier.
const ACH_KICKER = ['Trophy unlocked', 'Rare unlock', 'Epic unlock', 'Legendary unlock', 'Mythic unlock']
const SLOP_KICKER = ['New slopling', 'Rare slopling', 'Epic slopling', 'Legendary slopling', 'Mythic slopling']

/**
 * The unlock celebration: a rarity-graded reveal that fires on the owner's profile
 * when genuinely-new sloplings and/or trophies were just unlocked. Batched (flip
 * through one at a time, building up to the rarest), dismissible (backdrop / Esc /
 * button), graded from a quiet silver card to a glowing Mythic takeover. Sloplings
 * show their sprite; trophies their emoji. Sloplings come FIRST (the caller orders
 * the list). Lives only on the profile — never over a game — respects reduced motion
 * via CSS.
 */
export function UnlockCelebration({
  items,
  onClose,
}: {
  items: CelebrationItem[]
  onClose: () => void
}) {
  const [i, setI] = useState(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (items.length === 0) return null

  const idx = Math.min(i, items.length - 1)
  const item = items[idx]
  const isLast = idx >= items.length - 1
  const advance = () => (isLast ? onClose() : setI((n) => n + 1))

  const isSlop = item.kind === 'slopling'
  const tier = isSlop ? sloplingTier(item.slopling) : haloTier(item.achievement)
  const kicker = isSlop ? SLOP_KICKER[tier] : ACH_KICKER[tier]
  const rarity = isSlop ? sloplingRarityLabel(item.slopling) : rarityLabel(item.achievement)
  const name = isSlop ? item.slopling.name : item.achievement.name
  const flavor = isSlop ? item.slopling.flavor : item.achievement.description
  // namespaced so a slopling code and an achievement id can't collide as React keys
  const cardKey = isSlop ? `slop:${item.slopling.code}` : `ach:${item.achievement.id}`

  return createPortal(
    <div
      className={`celebrate-overlay celebrate--t${tier}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label={isSlop ? 'Slopling unlocked' : 'Achievement unlocked'}
    >
      {/* key re-mounts the card on advance so its entrance animation replays */}
      <div className="celebrate-card" key={cardKey}>
        <div className="celebrate__kicker mono">{kicker}</div>
        <div className="celebrate__medalwrap">
          <span className="celebrate__halo" aria-hidden="true" />
          {isSlop ? (
            <span className="celebrate__medal celebrate__medal--slopling">
              <SloplingSprite pose={item.slopling.spriteKey ?? 'idle'} size={100} />
            </span>
          ) : (
            <span className="celebrate__medal">{emojiFor(item.achievement.code)}</span>
          )}
        </div>
        <div className="celebrate__rarity">{rarity}</div>
        <h2 className="celebrate__name">{name}</h2>
        {flavor && <p className="celebrate__flavor">{flavor}</p>}
        <div className="celebrate__actions">
          <button type="button" className="btn btn--serve" onClick={advance}>
            {isLast ? 'Nice!' : 'Next →'}
          </button>
        </div>
        {items.length > 1 && (
          <div className="celebrate__count mono">
            {idx + 1} of {items.length}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

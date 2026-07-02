import { useEffect } from 'react'

/**
 * Reveal-on-scroll + ordered, evenly-paced load-in for the `.bloom-seq` /
 * `.bloom-in` entrance.
 *
 * Bloom elements sit hidden (opacity 0, in CSS) until they're in view, then
 * bloom — so cards below the fold don't animate unseen at load, and their
 * lazily-mounted thumbnails appear as part of the bloom instead of zapping in.
 *
 * Elements on screen at load are revealed on a single **timeline anchored at the
 * first reveal**, each the next even **step** after the previous in document
 * order — so the page blooms top-to-bottom with a uniform rhythm (banner, each
 * stat box, trophy, each game card, all evenly spaced) regardless of how big or
 * densely-packed each item is, and even though those sections render at
 * different times as their separate data fetches resolve. An element that
 * renders after its slot has passed simply blooms immediately (still in order).
 * Below-the-fold elements are observed and bloom promptly when scrolled to.
 *
 * Called once, at the app root.
 */
export function useBloomReveal(): void {
  useEffect(() => {
    const SELECTOR = '.bloom-seq > *, .bloom-in'
    const STEP_MS = 42 // even gap between consecutive items in the load-in wave
    const MAX_STEPS = 22 // ceiling so an unusually dense screen never waits too long
    // A batch that renders this long after the previous reveal is a NEW wave (a
    // sort change, a section toggle, a remount) — it restarts the stagger timeline
    // below. Comfortably larger than the gaps between the initial load's separate
    // section fetches (so they stay one wave), far smaller than the seconds before
    // a user re-sorts.
    const NEW_WAVE_GAP = 300

    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (typeof IntersectionObserver === 'undefined' || reduce) {
      document
        .querySelectorAll<HTMLElement>(SELECTOR)
        .forEach((el) => el.classList.add('is-revealed', 'bloom-done'))
      return
    }

    let timelineStart: number | null = null
    let seq = 0
    let lastScheduledAt = 0
    const timers = new Set<number>()

    // Reveal an element, then tag it "done" once its entrance has played, so the
    // one-shot `feed-rise` can't re-run when a hover animation (the feed card's
    // glow breathe) overrides `animation` and is then removed on mouse-out.
    const markRevealed = (el: HTMLElement) => {
      el.classList.add('is-revealed')
      const onEnd = (e: AnimationEvent) => {
        if (e.animationName !== 'feed-rise') return
        el.classList.add('bloom-done')
        el.removeEventListener('animationend', onEnd)
      }
      el.addEventListener('animationend', onEnd)
      const t = window.setTimeout(() => {
        timers.delete(t)
        el.classList.add('bloom-done')
        el.removeEventListener('animationend', onEnd)
      }, 1600)
      timers.add(t)
    }

    // Schedule an in-view element as the next even step on the shared timeline.
    const scheduleInOrder = (el: HTMLElement) => {
      const now = performance.now()
      // Restart the timeline for a new wave. Without this, timelineStart/seq stay
      // anchored at the very first load forever, so a later batch (sort change,
      // toggle) computes a target far in the past and reveals ALL at once — no
      // stagger, a choppy all-at-once pop instead of a smooth top-down wave.
      if (timelineStart === null || now - lastScheduledAt > NEW_WAVE_GAP) {
        timelineStart = now
        seq = 0
      }
      lastScheduledAt = now
      const target = timelineStart + Math.min(seq, MAX_STEPS) * STEP_MS
      seq += 1
      const wait = target - now
      if (wait <= 8) {
        markRevealed(el)
      } else {
        const id = window.setTimeout(() => {
          timers.delete(id)
          markRevealed(el)
        }, wait)
        timers.add(id)
      }
    }

    // Scrolled-into-view (below-the-fold) elements bloom promptly, small stagger.
    const io = new IntersectionObserver(
      (entries) => {
        let i = 0
        for (const e of entries) {
          if (!e.isIntersecting) continue
          io.unobserve(e.target)
          const el = e.target as HTMLElement
          el.style.setProperty('--rise-delay', `${Math.min(i++, 6) * STEP_MS}ms`)
          markRevealed(el)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.02 },
    )

    const scan = () => {
      const vh = window.innerHeight
      for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
        if (el.classList.contains('is-revealed') || el.dataset.bloomObs) continue
        el.dataset.bloomObs = '1'
        const rect = el.getBoundingClientRect()
        if (rect.top < vh * 0.92 && rect.bottom > 0) scheduleInOrder(el)
        else io.observe(el) // below the fold → wait until scrolled to
      }
    }

    scan()
    let raf = 0
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(scan)
    })
    mo.observe(document.body, { childList: true, subtree: true })

    return () => {
      io.disconnect()
      mo.disconnect()
      cancelAnimationFrame(raf)
      timers.forEach((id) => clearTimeout(id))
    }
  }, [])
}

/**
 * GAMESLOP STUDIO — THE MENU.
 *
 * The model-first, cross-provider curated catalog behind the composer chip. Hand-picked
 * like everything else on GameSlop: ~7 models a creator can actually tell apart, each with
 * a game-flavored one-liner, speed/cost tiers, and vision support — instead of a 300-row
 * provider dump. The long tail stays reachable through the off-menu escape hatch (the full
 * connect-a-model drawer), so curation never becomes a cage.
 *
 * KEY-AWARE ROUTING: an entry "lights up" when the creator has a key for its native
 * provider, OR an OpenRouter key (`orId` is the same model on OpenRouter's unified API) —
 * so a single OpenRouter key lights the whole menu. resolveMenuEntry picks the route.
 *
 * Hand-maintained like providers.ts' featured lists — update when a flagship ships. Cost
 * and speed tiers are coarse on purpose (the user pays their own provider, so this is a
 * relative "how much of MY money" signal, not a price sheet).
 */

import { getKey } from './keys'
import { PROVIDERS } from './providers'

export interface MenuEntry {
  /** Native model id (what the native provider's API expects). */
  id: string
  /** Native provider (providers.ts id). */
  providerId: string
  /** The same model on OpenRouter (vendor/model), when it exists there. */
  orId?: string
  /** Display name — usually the id, shortened when the id is unwieldy. */
  label: string
  /** One-liner written for the OUTPUT (games), kitchen register. */
  blurb: string
  /** 1–3 bolts. Relative, not benchmarked. */
  speed: 1 | 2 | 3
  /** 1–3 dollar signs — the user's own token bill, coarsely. */
  cost: 1 | 2 | 3
  /** Can read attached images (drives the vision tag). */
  vision: boolean
  section: 'house' | 'fast'
  badge?: string
}

export const MENU: MenuEntry[] = [
  {
    id: 'gpt-5.5',
    providerId: 'openai',
    orId: 'openai/gpt-5.5',
    label: 'gpt-5.5',
    blurb: 'The head chef — strongest all-round game code',
    speed: 2,
    cost: 3,
    vision: true,
    section: 'house',
    badge: "chef's pick",
  },
  {
    id: 'claude-opus-4-8',
    providerId: 'anthropic',
    orId: 'anthropic/claude-opus-4.8',
    label: 'claude-opus-4-8',
    blurb: 'Thinks before it cooks — deep logic, careful polish',
    speed: 1,
    cost: 3,
    vision: true,
    section: 'house',
  },
  {
    id: 'claude-sonnet-5',
    providerId: 'anthropic',
    orId: 'anthropic/claude-sonnet-5',
    label: 'claude-sonnet-5',
    blurb: 'The daily driver — sharp, quick, dependable',
    speed: 2,
    cost: 2,
    vision: true,
    section: 'house',
  },
  {
    id: 'gemini-2.5-pro',
    providerId: 'google',
    orId: 'google/gemini-2.5-pro',
    label: 'gemini-2.5-pro',
    blurb: 'Steady hands, huge context — long recipes welcome',
    speed: 2,
    cost: 2,
    vision: true,
    section: 'house',
  },
  {
    id: 'gpt-5.4-nano',
    providerId: 'openai',
    orId: 'openai/gpt-5.4-nano',
    label: 'gpt-5.4-nano',
    blurb: 'Prep cook — cranks out variants for pennies',
    speed: 3,
    cost: 1,
    vision: true,
    section: 'fast',
  },
  {
    id: 'claude-haiku-4-5',
    providerId: 'anthropic',
    orId: 'anthropic/claude-haiku-4.5',
    label: 'claude-haiku-4-5',
    blurb: 'Quick fry — snappy edits on a budget',
    speed: 3,
    cost: 1,
    vision: true,
    section: 'fast',
  },
  {
    id: 'llama-3.3-70b-versatile',
    providerId: 'groq',
    orId: 'meta-llama/llama-3.3-70b-instruct',
    label: 'llama-3.3-70b',
    blurb: 'Flash fry — near-instant first passes',
    speed: 3,
    cost: 1,
    vision: false,
    section: 'fast',
  },
]

/** Short provider marks for the menu rows (visual anchor, not a logo). */
export const PROVIDER_MARK: Record<string, string> = {
  openai: 'OAI',
  anthropic: 'ANT',
  google: 'GGL',
  groq: 'GRQ',
  openrouter: 'OR',
  custom: 'API',
}

/**
 * How we'd actually call this entry with the keys in this browser:
 * native key first, then the OpenRouter alias. null = no route (dim + "add key").
 */
export function resolveMenuEntry(e: MenuEntry): { providerId: string; model: string } | null {
  if (getKey(e.providerId).trim()) return { providerId: e.providerId, model: e.id }
  if (e.orId && getKey('openrouter').trim()) return { providerId: 'openrouter', model: e.orId }
  return null
}

/** The menu entry the current (providerId, model) selection corresponds to, if any. */
export function menuEntryFor(providerId: string, model: string): MenuEntry | null {
  return (
    MENU.find(
      (e) =>
        (e.providerId === providerId && e.id === model) ||
        (providerId === 'openrouter' && e.orId === model),
    ) ?? null
  )
}

/** Whether ANY provider has a stored key — drives the chip's "Connect a model" state. */
export function hasAnyKey(): boolean {
  return PROVIDERS.some((p) => getKey(p.id).trim().length > 0)
}

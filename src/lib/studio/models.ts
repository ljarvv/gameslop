/**
 * GAMESLOP STUDIO — live model discovery.
 *
 * Instead of hardcoding model ids (which rot fast), we pull the provider's own
 * `/models` list with the user's key after they paste it. The list is always
 * current and scoped to exactly what that key can call, so the editor never offers
 * a model the user can't actually use. All major providers expose this from the
 * browser (same CORS posture as their chat endpoint).
 */

import type { ProviderDef } from './providers'

const trimBase = (b: string) => b.replace(/\/+$/, '')

interface OpenAIList {
  data?: { id?: string }[]
}
interface GeminiModel {
  name?: string
  supportedGenerationMethods?: string[]
}
interface GeminiList {
  models?: GeminiModel[]
}

/**
 * Keep only models that actually work on the chat endpoint. The provider's /models list is
 * its ENTIRE catalog — including things that live on a different endpoint and thus 404 on
 * /chat/completions (as gpt-5.5-pro did): non-text families (embeddings, speech, image,
 * moderation…), the '-pro' flagship tiers (Responses API only), and '-instruct'/legacy models
 * (Completions API). We drop those so the dropdown never offers an unusable model.
 */
function isChatModel(id: string): boolean {
  const l = id.toLowerCase()
  // Non-text families — any provider.
  if (
    /embedding|tts|transcrib|audio|realtime|whisper|image|dall-?e|imagen|sora|veo|moderation|guard|rerank|computer-use|deep-research/.test(
      l,
    )
  ) {
    return false
  }
  // OpenRouter / OpenAI-compatible ids look like 'vendor/model'; their /chat/completions
  // serves ALL of them (an OpenRouter '…-instruct' IS a chat model), so keep them.
  if (l.includes('/')) return true
  // Bare OpenAI-style ids that are NOT on /chat/completions (they 404 there):
  //  · '-pro' flagship tiers (o1-pro, gpt-5.5-pro) route through the Responses API only
  //  · '-instruct' and the legacy davinci/babbage models use the Completions API
  if (/^(gpt|o\d|chatgpt).*-pro\b/.test(l)) return false
  if (/-instruct\b/.test(l)) return false
  if (/^(davinci|babbage|ada|curie|text-davinci|code-davinci|text-search|text-similarity)/.test(l)) return false
  return /^(gpt-|o\d|chatgpt|claude|gemini|llama|mi(xtral|stral)|deepseek|qwen|kimi|grok|command|gemma)/.test(l)
}

/** Fetch the available model ids for a provider + key (empty array on any failure). */
export async function listModels(
  provider: ProviderDef,
  apiKey: string,
  baseUrl?: string,
): Promise<string[]> {
  const base = trimBase(baseUrl || provider.baseUrl)
  if (!base || !apiKey.trim()) return []
  try {
    if (provider.kind === 'gemini') {
      const res = await fetch(`${base}/models?key=${encodeURIComponent(apiKey)}`)
      if (!res.ok) return []
      const json = (await res.json()) as GeminiList
      return (json.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m) => String(m.name ?? '').replace(/^models\//, ''))
        .filter((id) => id && !/embedding|aqa/i.test(id))
    }
    // OpenAI-compatible and Anthropic both return { data: [{ id }] }.
    const url = provider.kind === 'anthropic' ? `${base}/v1/models` : `${base}/models`
    const headers: Record<string, string> =
      provider.kind === 'anthropic'
        ? {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
          }
        : { Authorization: `Bearer ${apiKey}` }
    const res = await fetch(url, { headers })
    if (!res.ok) return []
    const json = (await res.json()) as OpenAIList
    const ids = (json.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean)
    // Anthropic only lists chat models; OpenAI-compatible lists everything → filter.
    return provider.kind === 'anthropic' ? ids : ids.filter(isChatModel)
  } catch {
    return []
  }
}

// We never hardcode model names (they rot — that's how the editor ended up
// defaulting to an older id). Instead we RANK the live-fetched list with a generic
// heuristic — newest version number, general-purpose over mini/specialized — so the
// default is always the best current model THIS key can actually call (e.g. lands on
// gpt-5.5 today, whatever's newest tomorrow), and the dropdown reads newest-first.
function scoreModel(id: string): number {
  const l = id.toLowerCase()
  let s = 0
  if (/(^|[^a-z])(mini|nano|lite|small|tiny|8b|7b|3b|1b)([^a-z]|$)/.test(l)) s -= 30
  if (/codex|audio|realtime|search|tts|transcribe|image|embedding|moderation|guard/.test(l)) s -= 100
  if (/(^|[^a-z])pro([^a-z]|$)/.test(l)) s -= 8 // flagship-pro is pricey/slow for a default
  if (/instruct/.test(l)) s -= 3
  // Version dominates everything else (newest flagship wins); the others are tiebreakers.
  const ver = l.match(/(\d+(?:\.\d+)?)/) // higher leading version ≈ newer
  if (ver) s += parseFloat(ver[1]) * 10
  if (/latest/.test(l)) s += 0.5
  // Prefer the canonical bare flagship ('gpt-5.5') over decorated same-version ids like
  // 'gpt-5.5-chat-latest', so the default is the standard model id a user expects.
  if (/^(gpt-\d[\d.]*|o\d)$/.test(l)) s += 1
  return s
}

function datedSnapshot(id: string): boolean {
  return /-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/.test(id)
}

const alias = (id: string) => id.replace(/-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/, '')

/** Clean + sort a raw model list best-first (newest general flagship leads). Drops a
 *  dated snapshot when its undated alias is present, to declutter the dropdown. */
export function rankModels(ids: string[]): string[] {
  const set = new Set(ids)
  return ids
    .filter((id) => !(datedSnapshot(id) && set.has(alias(id))))
    .sort((a, b) => scoreModel(b) - scoreModel(a))
}

/** Can this key call `id`? True on an exact match, or a dated-snapshot ↔ alias match, within the
 *  live list. When we have NO live list (fetch failed), assume yes so the curated list still shows. */
export function isModelAvailable(id: string, available: string[]): boolean {
  if (available.length === 0) return true
  if (available.includes(id)) return true
  const a = alias(id)
  return available.some((x) => x === a || alias(x) === id || alias(x) === a)
}

/** The short, curated picker list: a provider's recommended models that THIS key can actually
 *  call, best-first. If curation is stale (none match the live list), fall back to the top of the
 *  live ranking so the user is never stuck with an empty picker. */
export function featuredModels(recommended: string[], available: string[]): string[] {
  const rec = recommended.filter((id) => isModelAvailable(id, available))
  if (rec.length) return rec
  return rankModels(available).slice(0, 4)
}

/** The default model = the best available recommended one, else the best live model, else the
 *  provider's hardcoded fallback. */
export function pickDefaultModel(recommended: string[], available: string[], fallback: string): string {
  return featuredModels(recommended, available)[0] ?? fallback
}

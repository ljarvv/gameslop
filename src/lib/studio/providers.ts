/**
 * GAMESLOP STUDIO — BYOK provider registry.
 *
 * The MVP is bring-your-own-key: a Studio generation is a DIRECT call from the
 * user's browser to the model provider of their choice, paid for by their own
 * key. To get the widest possible model coverage from the least code we lean on
 * one fact — most providers speak the OpenAI `/chat/completions` wire format —
 * so a single 'openai' adapter covers OpenAI itself PLUS OpenRouter (300+ models
 * behind one key), Groq, DeepSeek, Mistral, Together, xAI, and any local server
 * (Ollama / LM Studio). Only Anthropic and Google need their own native adapter.
 *
 * `kind` selects the adapter in client.ts. `custom` lets the user point at any
 * OpenAI-compatible base URL we didn't pre-list.
 */

export type ProviderKind = 'openai' | 'anthropic' | 'gemini'

export interface ProviderDef {
  id: string
  label: string
  /** Which wire format / adapter to use (client.ts). */
  kind: ProviderKind
  /** Default API base (no trailing slash). The user can override for `custom`. */
  baseUrl: string
  /** The CURATED shortlist shown in the "Connect a model" picker, best-first. We intersect it
   *  with the key's live /models so we only ever offer models this key can actually call, and it
   *  stays short (3-ish) instead of dumping the provider's whole catalog. Hand-maintained — update
   *  when a provider ships a new flagship. A power user can still type any id via "specific model id".
   *  Keep the most powerful FIRST — it becomes the default. */
  models: string[]
  defaultModel: string
  /** Where the user gets a key (shown in the settings drawer). */
  keyUrl: string
  /** Honest browser-reachability note. Some long-tail endpoints don't send CORS
   *  headers and would need a proxy later; the big ones here are browser-OK. */
  note?: string
  /** The user supplies the base URL + model themselves. */
  custom?: boolean
  /** OpenAI deprecated `max_tokens` for its newer models (gpt-5 / o-series reject it)
   *  in favor of `max_completion_tokens`; other OpenAI-compatible servers (OpenRouter,
   *  Groq, local) still expect `max_tokens`. Defaults to `max_tokens` when unset. */
  tokenParam?: 'max_tokens' | 'max_completion_tokens'
  /** Max OUTPUT tokens to request from this provider's flagship models. Studio regenerates
   *  the WHOLE game file on every edit, so this is the hard ceiling on game size — too low
   *  and a big game is truncated mid-file (a broken build). Set to each provider's real per-
   *  response cap; the client walks DOWN a size ladder if a specific model rejects the value,
   *  so it always uses the largest size that model accepts. 64k ≈ 256 KB of code. Falls back
   *  to DEFAULT_MAX_TOKENS. NOTE: this is a MODEL limit — no model emits more than ~64k tokens
   *  in one reply, so genuinely huge games need the targeted-edit path, not a bigger number. */
  maxTokens?: number
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'anthropic/claude-sonnet-5',
      'openai/gpt-5.5',
      'google/gemini-2.5-pro',
      'deepseek/deepseek-chat',
    ],
    defaultModel: 'anthropic/claude-sonnet-5',
    keyUrl: 'https://openrouter.ai/keys',
    maxTokens: 64000,
    note: 'One key, hundreds of models. Browser-friendly. The easiest way in.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    models: ['claude-opus-4-8', 'claude-sonnet-5', 'claude-haiku-4-5'],
    defaultModel: 'claude-opus-4-8',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    maxTokens: 64000,
    note: 'Strong one-shot HTML. Uses the official browser-access opt-in header.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-nano'],
    defaultModel: 'gpt-5.5',
    keyUrl: 'https://platform.openai.com/api-keys',
    // OpenAI's newer models reject the legacy `max_tokens` param.
    tokenParam: 'max_completion_tokens',
    maxTokens: 64000,
    note: 'gpt-5.5 makes the best games; gpt-5.4-nano is the fast, cheap option.',
  },
  {
    id: 'google',
    label: 'Google (Gemini)',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    defaultModel: 'gemini-2.5-pro',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    maxTokens: 64000,
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'moonshotai/kimi-k2-instruct'],
    defaultModel: 'llama-3.3-70b-versatile',
    keyUrl: 'https://console.groq.com/keys',
    maxTokens: 32000,
    note: 'Very fast. OpenAI-compatible.',
  },
  {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    kind: 'openai',
    baseUrl: '',
    models: [],
    defaultModel: '',
    keyUrl: '',
    custom: true,
    note: 'DeepSeek, Mistral, Together, xAI, a local Ollama/LM Studio — paste any /v1 base URL.',
  },
]

export function getProvider(id: string): ProviderDef {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0]
}

/**
 * Guess the provider from an API key's prefix, so the user just pastes a key and
 * we detect the rest. Order matters — the specific prefixes must be checked before
 * the generic `sk-`. Returns null when the format isn't recognizable (a Mistral /
 * Together / custom key), in which case the UI falls back to a manual picker.
 */
export function detectProviderId(key: string): string | null {
  const k = key.trim()
  if (!k) return null
  if (k.startsWith('sk-ant-')) return 'anthropic'
  if (k.startsWith('sk-or-')) return 'openrouter'
  if (k.startsWith('gsk_')) return 'groq'
  if (k.startsWith('AIza')) return 'google'
  if (k.startsWith('sk-')) return 'openai' // sk-proj-, sk-svcacct-, legacy sk-
  return null
}

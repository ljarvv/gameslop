/**
 * GAMESLOP STUDIO — unified, multi-provider streaming client (BYOK).
 *
 * One entry point, `streamCompletion`, fans out to three adapters by wire format:
 *  - 'openai'    → POST {base}/chat/completions   (OpenAI, OpenRouter, Groq, DeepSeek,
 *                                                   Mistral, Together, local Ollama/LM Studio…)
 *  - 'anthropic' → POST {base}/v1/messages        (Claude; with the official browser opt-in header)
 *  - 'gemini'    → POST {base}/models/{m}:streamGenerateContent
 *
 * The user's key is passed in (read from localStorage by the caller) and sent
 * straight to the provider — never to a GameSlop server. All three stream Server-
 * Sent Events; we decode them into plain text deltas via `onDelta` and return the
 * full text. Pass an AbortSignal to support a Stop button.
 */

import type { ProviderDef } from './providers'

/** A vision input attached to the last user message. `data` is base64 with NO `data:` prefix. */
export interface ImageInput {
  mime: string
  data: string
}

export interface StreamOpts {
  provider: ProviderDef
  apiKey: string
  model: string
  /** Override the provider's default base (the 'custom' provider needs this). */
  baseUrl?: string
  system: string
  messages: { role: 'user' | 'assistant'; content: string }[]
  /** Optional images — folded into the LAST user turn in each provider's native format. */
  images?: ImageInput[]
  maxTokens?: number
  signal?: AbortSignal
  onDelta: (text: string) => void
}

// Fallback ceiling for providers/custom endpoints that don't declare their own (providers.ts
// sets the real per-provider caps). Studio regenerates the whole game file each edit, so this
// is effectively the max game size before truncation.
const DEFAULT_MAX_TOKENS = 16000
// If a model rejects our requested output size, walk DOWN this ladder to the largest value it
// accepts. Each rejection 400s BEFORE any generation (nothing billed), so stepping down is
// cheap — and we never quietly collapse to a tiny floor when a bigger size would have worked.
const TOKEN_LADDER = [64000, 48000, 32000, 24000, 16000, 8000]

// An ensureOk error tagged as "you asked for more output tokens than this model allows", so
// streamCompletion can transparently retry smaller instead of failing the whole build.
interface TokenError extends Error {
  tokenTooLarge?: boolean
}

// Thrown when the model ran out of output room mid-file — the game would be broken, so we
// reject it (the caller keeps the previous working version and shows this message).
export function truncationError(): Error {
  return new Error(
    'The model ran out of output room before finishing its reply, so this build would be broken. Your previous version is untouched. Try again with a smaller, focused change, or switch to a model with a larger output limit.',
  )
}

// --- vision: fold images into the last user turn, per provider wire format ---

function lastUserIndex(messages: StreamOpts['messages']): number {
  return messages.map((m) => m.role).lastIndexOf('user')
}

/** OpenAI-compatible: content becomes an array of text + image_url parts (data URLs). */
function openAiMessages(messages: StreamOpts['messages'], images?: ImageInput[]): unknown[] {
  if (!images?.length) return messages
  const li = lastUserIndex(messages)
  return messages.map((m, i) =>
    i === li
      ? {
          role: m.role,
          content: [
            { type: 'text', text: m.content },
            ...images.map((im) => ({
              type: 'image_url',
              image_url: { url: `data:${im.mime};base64,${im.data}` },
            })),
          ],
        }
      : m,
  )
}

/** Anthropic: content becomes text + image blocks with a base64 source. The LAST user turn
 *  (which carries the full game on edits) is marked as a prompt-cache breakpoint — an
 *  immediate correction round re-sends the identical prefix at ~10% of the input price.
 *  (Sub-minimum prompts silently ignore the marker; a cache write costs +25% once — a clear
 *  net win whenever any follow-up reuses it.) */
function anthropicMessages(messages: StreamOpts['messages'], images?: ImageInput[]): unknown[] {
  const li = lastUserIndex(messages)
  return messages.map((m, i) => {
    if (i !== li) return m
    const blocks: Record<string, unknown>[] = [
      { type: 'text', text: m.content },
      ...(images ?? []).map((im) => ({
        type: 'image',
        source: { type: 'base64', media_type: im.mime, data: im.data },
      })),
    ]
    blocks[blocks.length - 1].cache_control = { type: 'ephemeral' }
    return { role: m.role, content: blocks }
  })
}

/** Gemini: parts become text + inline_data blobs, model turn is 'model' not 'assistant'. */
function geminiContents(messages: StreamOpts['messages'], images?: ImageInput[]): unknown[] {
  const li = lastUserIndex(messages)
  return messages.map((m, i) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [
      { text: m.content },
      ...(i === li && images?.length
        ? images.map((im) => ({ inline_data: { mime_type: im.mime, data: im.data } }))
        : []),
    ],
  }))
}

export async function streamCompletion(opts: StreamOpts): Promise<string> {
  if (!opts.apiKey.trim()) throw new Error('Add your API key first (the gear icon).')
  if (!opts.model.trim()) throw new Error('Pick a model first.')
  // The requested output ceiling: caller override → the provider's declared cap → the safe
  // fallback. Regenerating the whole file needs real headroom or big games truncate.
  const ceiling = opts.maxTokens ?? opts.provider.maxTokens ?? DEFAULT_MAX_TOKENS
  const call = (max: number): Promise<string> => {
    const o: StreamOpts = { ...opts, maxTokens: max }
    switch (opts.provider.kind) {
      case 'anthropic':
        return streamAnthropic(o)
      case 'gemini':
        return streamGemini(o)
      default:
        return streamOpenAI(o)
    }
  }
  // Try the ceiling, then progressively smaller sizes from the ladder — but ONLY step down on
  // a "your max_tokens is too big" reject. A truncation (the model accepted the size and still
  // ran out) is terminal: stepping down would only make it worse, so it propagates.
  const sizes = [ceiling, ...TOKEN_LADDER.filter((n) => n < ceiling)]
  let lastErr: unknown
  for (const size of sizes) {
    try {
      return await call(size)
    } catch (err) {
      if ((err as TokenError)?.tokenTooLarge) {
        lastErr = err
        continue
      }
      throw err
    }
  }
  throw lastErr ?? new Error(`${opts.provider.label} rejected the request.`)
}

// --- shared SSE plumbing ----------------------------------------------------

/** Yield the payload of each `data:` line from an SSE response body. */
async function* sseLines(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = res.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buf = ''
  try {
    while (true) {
      if (signal?.aborted) return
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let nl: number
      // SSE frames are newline-delimited; a `data:` line carries one JSON chunk.
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line.startsWith('data:')) yield line.slice(5).trim()
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }
}

async function ensureOk(res: Response, label: string): Promise<void> {
  if (res.ok) return
  let detail = ''
  try {
    detail = await res.text()
  } catch {
    /* ignore */
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`${label} rejected your API key (${res.status}). Check it in the gear menu.`)
  }
  // Trim provider error bodies so a wall of JSON doesn't land in the UI.
  const snippet = detail.replace(/\s+/g, ' ').slice(0, 240)
  const err: TokenError = new Error(`${label} error ${res.status}${snippet ? `: ${snippet}` : ''}`)
  // "max_tokens exceeds this model's limit" comes back as a 400 — tag it so streamCompletion
  // retries at a smaller size instead of surfacing a confusing error.
  if (
    res.status === 400 &&
    /max_tokens|max_completion_tokens|maxoutputtokens|output.{0,12}token|token.{0,24}(exceed|limit|large|maximum|greater)/i.test(
      detail,
    )
  ) {
    err.tokenTooLarge = true
  }
  throw err
}

/** Wrap fetch so a CORS/network failure becomes a readable hint, not "Failed to fetch". */
async function post(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch {
    throw new Error(
      `Couldn't reach ${label}. Check the model id and base URL, your connection, or whether the provider allows browser (CORS) requests.`,
    )
  }
}

const trimBase = (b: string) => b.replace(/\/+$/, '')

// --- OpenAI-compatible (the workhorse: OpenAI / OpenRouter / Groq / local …) ---

async function streamOpenAI(opts: StreamOpts): Promise<string> {
  const base = trimBase(opts.baseUrl || opts.provider.baseUrl)
  const res = await post(
    `${base}/chat/completions`,
    {
      method: 'POST',
      signal: opts.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model,
        // OpenAI uses max_completion_tokens; other compatible servers use max_tokens.
        [opts.provider.tokenParam ?? 'max_tokens']: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
        stream: true,
        messages: [{ role: 'system', content: opts.system }, ...openAiMessages(opts.messages, opts.images)],
      }),
    },
    opts.provider.label,
  )
  await ensureOk(res, opts.provider.label)

  let full = ''
  let truncated = false
  for await (const data of sseLines(res, opts.signal)) {
    if (data === '[DONE]') break
    try {
      const json = JSON.parse(data)
      const choice = json.choices?.[0]
      const delta: string | undefined = choice?.delta?.content
      if (delta) {
        full += delta
        opts.onDelta(delta)
      }
      // finish_reason 'length' = the model was cut off at max tokens (a broken game).
      if (choice?.finish_reason === 'length') truncated = true
    } catch {
      /* keep-alive or partial frame — ignore */
    }
  }
  if (truncated) throw truncationError()
  return full
}

// --- Anthropic native -------------------------------------------------------

async function streamAnthropic(opts: StreamOpts): Promise<string> {
  const base = trimBase(opts.baseUrl || opts.provider.baseUrl)
  const res = await post(
    `${base}/v1/messages`,
    {
      method: 'POST',
      signal: opts.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': '2023-06-01',
        // Official opt-in that lets the Anthropic API be called from a browser.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: opts.model,
        max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
        stream: true,
        // The static system prompt is the second cache breakpoint (see anthropicMessages).
        system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }],
        messages: anthropicMessages(opts.messages, opts.images),
      }),
    },
    opts.provider.label,
  )
  await ensureOk(res, opts.provider.label)

  let full = ''
  let truncated = false
  for await (const data of sseLines(res, opts.signal)) {
    try {
      const json = JSON.parse(data)
      // Text arrives as content_block_delta frames; ignore start/stop/ping/usage.
      if (json.type === 'content_block_delta' && typeof json.delta?.text === 'string') {
        full += json.delta.text
        opts.onDelta(json.delta.text)
      } else if (json.type === 'message_delta' && json.delta?.stop_reason === 'max_tokens') {
        // The message ended because it hit max_tokens — the game is cut off.
        truncated = true
      }
    } catch {
      /* ignore non-JSON keep-alives */
    }
  }
  if (truncated) throw truncationError()
  return full
}

// --- Google Gemini native ---------------------------------------------------

async function streamGemini(opts: StreamOpts): Promise<string> {
  const base = trimBase(opts.baseUrl || opts.provider.baseUrl)
  const url = `${base}/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(opts.apiKey)}`
  const res = await post(
    url,
    {
      method: 'POST',
      signal: opts.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.system }] },
        contents: geminiContents(opts.messages, opts.images),
        generationConfig: { maxOutputTokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS },
      }),
    },
    opts.provider.label,
  )
  await ensureOk(res, opts.provider.label)

  let full = ''
  let truncated = false
  for await (const data of sseLines(res, opts.signal)) {
    try {
      const json = JSON.parse(data)
      const cand = json.candidates?.[0]
      const parts: { text?: string }[] = cand?.content?.parts ?? []
      for (const p of parts) {
        if (typeof p.text === 'string' && p.text) {
          full += p.text
          opts.onDelta(p.text)
        }
      }
      if (cand?.finishReason === 'MAX_TOKENS') truncated = true
    } catch {
      /* ignore */
    }
  }
  if (truncated) throw truncationError()
  return full
}

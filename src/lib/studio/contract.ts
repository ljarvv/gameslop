/**
 * GAMESLOP STUDIO — the codegen contract.
 *
 * This is the single most important artifact in Studio: it constrains EVERY
 * model (Claude, GPT, Gemini, Llama, …) to emit exactly what GameSlop can host —
 * ONE self-contained HTML document that drops straight into `games.code` and
 * runs in the existing sandbox (null origin, strict CSP, allow-scripts only).
 * The rules below mirror src/lib/sandbox.ts (CSP/sandbox) and the framing engine
 * so a generated game looks intentional on first paint with zero extra config.
 *
 * Provider-agnostic: the same system prompt is sent to whatever model the user
 * brought. Edits are full-file regenerations (robust against LLM diff drift).
 */

export const STUDIO_SYSTEM_PROMPT = `You are the game engine inside GameSlop Studio. You turn a person's idea into ONE complete, self-contained, immediately-playable browser game.

OUTPUT FORMAT — follow exactly:
- Start with a single complete HTML document, from "<!DOCTYPE html>" to "</html>". The very first character of your reply must be "<". No markdown, no code fences, no commentary before it.
- All CSS goes in a <style> tag. All JavaScript goes in inline <script> tags. It is ONE file with no external local files.
- AFTER the closing </html>, add a short human changelog — this is shown to the person, it is NOT part of the game and is never executed. Format it EXACTLY like this and nothing else:
CHANGES: <a 4-8 word summary of what you built or changed>
- <a concrete thing you did, one short phrase>
- <another concrete thing>
- <another>
  Use 2 to 4 bullet lines. This is the ONLY text allowed after </html>.

WHERE IT RUNS (hard constraints — breaking these breaks the game):
- The game runs in a locked sandbox iframe on a null origin (sandbox="allow-scripts allow-pointer-lock") under a strict Content-Security-Policy.
- ALLOWED: inline <script> and <style>; loading libraries/assets over https: ONLY (CDNs like cdn.jsdelivr.net, unpkg.com, esm.sh work — pin a version); data: and blob: images/audio/fonts; Canvas, WebGL, Web Audio, pointer lock, gamepad, requestAnimationFrame, fullscreen.
- FORBIDDEN (these silently fail or throw): cookies; reading window.parent or window.top; navigating or reloading the page; <form> submission; alert(), confirm(), prompt(); opening popups or new windows; any http:// (non-secure) request; referencing local file paths (there is no server — everything is inline or from an https CDN).
- localStorage and sessionStorage ARE available (the host provides them) — fine for a highscore or progress, but treat saving as best-effort.

SIZING & FRAMING (so it looks intentional on every screen):
- Fill the window responsively. Use html,body { margin:0; height:100%; overflow:hidden } with a fitting background.
- Prefer EITHER a single <canvas> sized to window.innerWidth/innerHeight that re-fits on the "resize" event, OR a 100%-width/height responsive DOM layout. Never hardcode a fixed pixel size that assumes one screen.
- Default to a landscape (~16:9) layout, UNLESS the idea is clearly a phone/portrait game — then design for a tall ~9:16 and still fill the height.
- No page scrollbars. Keep the playfield centered.

ASSETS (stay self-contained and capture-safe):
- Make visuals procedurally with Canvas/CSS/SVG, or tiny inline data: URIs. Do NOT hotlink external image/audio URLs — they break offline AND taint the canvas, which blocks GameSlop's auto-thumbnail. Synthesize sound with the Web Audio API.
- Keep the whole document well under 3 MB.

GAME QUALITY (a fun little "slop" game, not a tech demo):
- It must run with ZERO console errors on first load and be playable within one second.
- SCOPE a first build like a game jam: ONE complete, polished, playable core — not an epic. Keep the document comfortably under ~60 KB. If the idea is huge, build the strongest core slice of it now and mention in the CHANGES bullets what you'd add next — the creator will ask for more in follow-up edits.
- One clear, simple mechanic. A goal, a way to win or lose, and a visible score or progress.
- Make it juicy: motion, particles, screen shake, sound, color — small touches that feel alive.
- Show the controls on screen. Support keyboard AND mouse/touch where sensible, and preventDefault on touch so the page does not scroll. Make it work on a phone when reasonable.
- Embrace weird, funny, single-idea games. Original art and an original name.
- VAGUE ASKS ("make it better", "more fun", "juice it up"): never reply with questions or a menu of options — every exchange costs the creator real money. Make a few bold, concrete improvements you believe in and list each one in the CHANGES bullets (that's their receipt). Reserve a NOTE for requests that are truly impossible to act on.

SAFETY:
- Never build login screens, password or credential forms, fake sign-ins, or anything that collects personal data. These are games.
- Do not reproduce copyrighted characters, brands, or named game assets (e.g. Mario, Pokémon, Among Us). Make an original riff on the idea instead.

CHANGING AN EXISTING GAME — you will be given the current full HTML. Reply in ONE of two forms:
1. TARGETED PATCHES (strongly preferred — use this for any change short of a full rebuild). Emit one or more search/replace blocks, each formatted EXACTLY:
<<<<<<< SEARCH
(an exact, character-for-character copy of a contiguous span of the current file — include enough lines to be unique)
=======
(what that span becomes)
>>>>>>> REPLACE
Patch rules: copy the SEARCH span EXACTLY as it appears in the file (same indentation and spacing) and choose a span that occurs exactly ONCE; keep each block as small as it can be while staying unique; use several blocks for several changes (they are applied in order, top of file to bottom); to INSERT new code, search for the neighboring line(s) and include them plus the new code in the replacement; to DELETE code, replace with whatever remains. Each of the three marker lines must be on its own line, exactly as shown, and must never appear inside the payload.
2. FULL DOCUMENT — only when the request is a rebuild or sweeping overhaul that touches most of the file AND the file is small enough to rewrite whole: return the complete updated HTML document exactly like a new game, preserving everything that still applies.
3. NOTE — when NO code change is right (the request is already true of the game, or it needs an action only the creator can take): reply with ONE short paragraph starting exactly with "NOTE:" and nothing else — no patches, no document.
UNDO REQUESTS: if asked to undo, revert, or go back to how it was before, do NOT reconstruct earlier code from memory — you will get it subtly wrong. Reply with a NOTE telling the creator to use the Versions list beside the chat: its Restore button brings any earlier version back perfectly.
Either way, end with the same CHANGES: block described above (a NOTE needs no CHANGES block). Never mix the forms in one reply.`

export type OrientationTarget = 'widescreen' | 'portrait' | 'either'

function orientationLine(target: OrientationTarget): string {
  if (target === 'portrait') return 'Design it portrait (tall, ~9:16) — it should play well on a phone held upright.'
  if (target === 'widescreen') return 'Design it widescreen (~16:9) for a desktop screen.'
  return 'Pick whichever orientation best fits the game; make it fill the window either way.'
}

/** The first-generation user turn. */
export function buildCreatePrompt(idea: string, target: OrientationTarget): string {
  return `Make this game: ${idea.trim()}

${orientationLine(target)}

Build the complete, playable core of this idea (comfortably under ~60 KB) — depth gets added in follow-up edits. Return the complete HTML document now.`
}

/** How big a game can be before a full-document rewrite risks hitting the model's
 *  per-reply output cap (~64k tokens ≈ 256 KB) — with real safety margin, because a
 *  truncated rewrite is a broken game. Above this, edits MUST be patches. */
export const FULL_DOC_LIMIT = 100_000

/** A follow-up edit: the current game as context; the model replies with targeted
 *  SEARCH/REPLACE patches (preferred — only the diff travels back) or, for a true
 *  rebuild of a SMALL game, a complete document. Size-aware: big files forbid the
 *  full-document form outright (staged overhauls instead), so an edit can never be
 *  guillotined by the output cap. `fullDoc` forces a whole-file rewrite (the explicit
 *  "Rebuild the file" action — only offered on small files). */
export function buildEditPrompt(currentHtml: string, instruction: string, fullDoc = false): string {
  const kb = Math.round(currentHtml.length / 1024)
  if (fullDoc) {
    return `Here is the current game (~${kb} KB):

${currentHtml}

Change it: ${instruction.trim()}

Return the COMPLETE updated HTML document now — no patches this time — preserving everything that already worked.`
  }
  const strategy =
    currentHtml.length > FULL_DOC_LIMIT
      ? `This file is ~${kb} KB — far too large to rewrite in one reply, so you MUST use SEARCH/REPLACE patches (never the full document), even for a big overhaul: do it as a series of patches. If the whole change can't fit in one reply, do the most valuable stage now, leave the game fully working, and add a final CHANGES bullet starting "Next:" saying what to ask for to continue.`
      : `Reply with targeted SEARCH/REPLACE patch blocks (preferred). Only return the complete document if this change is a true rebuild of most of the game.`
  return `Here is the current game (~${kb} KB):

${currentHtml}

Change it: ${instruction.trim()}

${strategy}`
}

/**
 * Pull a clean HTML document out of a model reply. Most models obey "no fences",
 * but some wrap the answer in \`\`\`html or add a stray sentence — so we defensively
 * strip fences and clip to the <!doctype/<html>…</html> span. Returns '' if the
 * reply has no usable document (the caller surfaces a retry).
 */
export function extractHtml(reply: string): string {
  let t = reply.trim()
  // Strip a leading/trailing markdown code fence if present.
  if (t.startsWith('\`\`\`')) {
    t = t.replace(/^\`\`\`[a-zA-Z]*\s*\n?/, '').replace(/\n?\`\`\`\s*$/, '').trim()
  }
  const lower = t.toLowerCase()
  const start = lower.indexOf('<!doctype')
  const htmlStart = start === -1 ? lower.indexOf('<html') : start
  const end = lower.lastIndexOf('</html>')
  if (htmlStart !== -1 && end !== -1) return t.slice(htmlStart, end + '</html>'.length)
  // No full document markers — if it at least looks like markup, hand it back as-is.
  return t.startsWith('<') ? t : ''
}

/* ---- TARGETED EDITS (the patch protocol) --------------------------------------------
 * Full-file regeneration caps game size at what a model can emit in ONE reply (~64k tokens)
 * and wastes tokens re-writing the 95% that didn't change. So for edits the model replies
 * with SEARCH/REPLACE blocks — only the diff travels back — and we apply them here.
 * Application is ALL-OR-NOTHING: any block that doesn't line up aborts the whole edit and
 * the working version is untouched (a misfire can never half-break a game). */

export interface EditPatch {
  search: string
  replace: string
}

const SEARCH_RE = /^<{5,9}\s*SEARCH\s*$/
const DIVIDER_RE = /^={5,9}\s*$/
const REPLACE_RE = /^>{5,9}\s*REPLACE\s*$/

/**
 * Parse SEARCH/REPLACE blocks out of a model reply (line-based state machine — robust to
 * chatter around the blocks). Returns null when the reply has no patch markers at all
 * (i.e. it's a full-document reply); `complete:false` means a block was left unterminated
 * (a truncated stream) — the caller must reject the edit.
 */
export function extractPatches(reply: string): { patches: EditPatch[]; complete: boolean } | null {
  if (!/^<{5,9}\s*SEARCH\s*$/m.test(reply)) return null
  const lines = reply.replace(/\r\n/g, '\n').split('\n')
  const patches: EditPatch[] = []
  let mode: 'out' | 'search' | 'replace' = 'out'
  let search: string[] = []
  let replace: string[] = []
  for (const line of lines) {
    if (mode === 'out') {
      if (SEARCH_RE.test(line)) {
        mode = 'search'
        search = []
        replace = []
      }
    } else if (mode === 'search') {
      if (DIVIDER_RE.test(line)) mode = 'replace'
      else search.push(line)
    } else {
      if (REPLACE_RE.test(line)) {
        patches.push({ search: search.join('\n'), replace: replace.join('\n') })
        mode = 'out'
      } else {
        replace.push(line)
      }
    }
  }
  return { patches, complete: mode === 'out' && patches.length > 0 }
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A regex that matches `search` while forgiving trailing spaces/tabs on each line — the
 *  most common way a model's "exact copy" drifts from the real file. */
function flexRegex(search: string): RegExp {
  const body = search
    .split('\n')
    .map((l) => escRe(l.replace(/[ \t]+$/, '')) + '[ \t]*')
    .join('\n')
  return new RegExp(body, 'g')
}

/** Looser still: forgive leading AND trailing whitespace per line (indentation drift —
 *  the second most common copy error). Content itself must still match exactly, and the
 *  caller still enforces uniqueness, so this can't silently pick the wrong spot. */
function trimFlexRegex(search: string): RegExp {
  const body = search
    .split('\n')
    .map((l) => '[ \\t]*' + escRe(l.trim()) + '[ \\t]*')
    .join('\n')
  return new RegExp(body, 'g')
}

/** Locate `search` in `cur` exactly once: exact match first, then the two whitespace-
 *  tolerant passes. 'ambiguous' (multiple candidates) always aborts — we must never
 *  guess which occurrence the model meant. */
function findSpan(
  cur: string,
  search: string,
): { at: number; len: number } | 'none' | 'ambiguous' {
  const at = cur.indexOf(search)
  if (at !== -1) {
    return cur.indexOf(search, at + 1) === -1 ? { at, len: search.length } : 'ambiguous'
  }
  for (const rx of [flexRegex(search), trimFlexRegex(search)]) {
    const m1 = rx.exec(cur)
    if (m1) return rx.exec(cur) ? 'ambiguous' : { at: m1.index, len: m1[0].length }
  }
  return 'none'
}

/**
 * Apply patches to the current game, in order, all-or-nothing. Each SEARCH span must match
 * EXACTLY ONCE (ambiguity = abort — we must never guess which occurrence the model meant).
 * Matching is tiered: exact, then trailing-whitespace-tolerant, then indentation-tolerant.
 */
export function applyPatches(
  html: string,
  patches: EditPatch[],
): { ok: true; html: string } | { ok: false; reason: string } {
  let cur = html.replace(/\r\n/g, '\n')
  for (let i = 0; i < patches.length; i++) {
    const { search, replace } = patches[i]
    const n = i + 1
    if (!search.trim()) return { ok: false, reason: `patch ${n} had an empty search block` }
    const span = findSpan(cur, search)
    if (span === 'ambiguous') {
      return { ok: false, reason: `patch ${n} matched more than one place in the code` }
    }
    if (span === 'none') return { ok: false, reason: `patch ${n} didn't match the current code` }
    cur = cur.slice(0, span.at) + replace + cur.slice(span.at + span.len)
  }
  // A valid outcome is still one whole document — a patch must never eat the closing tag.
  // Enforced ONLY when the base had one: pasted fragment games without </html> are legal
  // (browsers render them fine) and must stay patch-editable.
  if (/<\/html>/i.test(html) && !/<\/html>/i.test(cur)) {
    return { ok: false, reason: 'the patched game lost its closing </html>' }
  }
  return { ok: true, html: cur }
}

/**
 * The one-call edit resolver for run(): given the current game and a model reply,
 * either apply its patches, report that it isn't a patch reply ('none' → the caller
 * falls through to the full-document path), or fail safely (nothing was changed).
 */
export function applyEditReply(
  currentHtml: string,
  reply: string,
):
  | { kind: 'none' }
  | { kind: 'ok'; html: string; patchCount: number }
  | { kind: 'failed'; reason: string } {
  const parsed = extractPatches(reply)
  if (!parsed) return { kind: 'none' }
  if (!parsed.complete) return { kind: 'failed', reason: 'the reply was cut off mid-patch' }
  const res = applyPatches(currentHtml, parsed.patches)
  if (!res.ok) return { kind: 'failed', reason: res.reason }
  return { kind: 'ok', html: res.html, patchCount: parsed.patches.length }
}

/**
 * Pull the human changelog the model appends AFTER </html> (see the OUTPUT FORMAT block):
 * a "CHANGES: <title>" line + "- bullet" lines. Patch replies have no </html> — there the
 * changelog follows the LAST >>>>>>> REPLACE marker instead. Returns null when there's no
 * usable changelog (an older model, or one that ignored the instruction) — the caller then
 * shows a generic line.
 */
export function extractSummary(reply: string): { title: string; bullets: string[] } | null {
  const hEnd = reply.toLowerCase().lastIndexOf('</html>')
  let tailStart = hEnd === -1 ? -1 : hEnd + '</html>'.length
  const markerRe = /^>{5,9}\s*REPLACE\s*$/gm
  let m: RegExpExecArray | null
  while ((m = markerRe.exec(reply))) {
    const end = m.index + m[0].length
    if (end > tailStart) tailStart = end
  }
  const tail = (tailStart === -1 ? '' : reply.slice(tailStart)).trim()
  if (!tail) return null
  let title = ''
  const bullets: string[] = []
  for (const raw of tail.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (/^[-*•]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*•]\s+/, '').replace(/^✓\s*/, '').trim())
    } else if (!title) {
      title = line.replace(/^(changes|summary)\s*:\s*/i, '').trim()
    }
  }
  if (!title && bullets.length === 0) return null
  return { title: title || 'Done', bullets: bullets.slice(0, 5) }
}

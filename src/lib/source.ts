export type DetectedSource = 'empty' | 'url' | 'code'

/** Auto-detect what the creator dropped in the one box: a bare http(s) link on
 *  its own → a hosted game; anything else (markup, multi-line, code) → HTML.
 *  Shared by the Serve-slop box (SubmitGame) and the draft/edit box (PreviewPage)
 *  so both treat code / URL / dropped files identically. */
export function detectSource(s: string): DetectedSource {
  const t = s.trim()
  if (!t) return 'empty'
  if (/^https?:\/\/\S+$/i.test(t) && !t.includes('<')) return 'url'
  return 'code'
}

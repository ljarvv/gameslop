import { strFromU8, unzipSync } from 'fflate'

/**
 * Option A: take a dropped zip of a static game (index.html + sibling CSS/JS +
 * small assets) and FOLD it into one self-contained HTML string — inlining
 * <link> stylesheets, <script src> files, and local images/audio/fonts as
 * data-URIs. The result drops straight into GAMESLOP's single-blob `code`
 * model (sandboxed srcdoc), no hosting required.
 *
 * Returns the folded HTML + a little metadata, or a friendly redirect message
 * for the cases inlining can't handle (build projects, engine exports, oversize).
 */
export type InlineResult =
  | { ok: true; html: string; fileCount: number; entry: string; meta: BundleMeta }
  | { ok: false; message: string }

export interface BundleMeta {
  title?: string
  description?: string
}

// Past this (the folded HTML, base64 included) we redirect to host-and-link.
const MAX_HTML_BYTES = 3_500_000

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4',
  mp4: 'video/mp4', webm: 'video/webm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  json: 'application/json', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
}

function extOf(path: string): string {
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase()
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i + 1)
}

/** Resolve a relative ref (from a file in `baseDir`) to a zip key, or '' if it's
 *  external (http/data/protocol-relative) or unresolvable. */
function resolvePath(baseDir: string, ref: string): string {
  let r = ref.split('?')[0].split('#')[0].trim()
  if (!r || /^([a-z]+:)?\/\//i.test(r) || r.startsWith('data:') || r.startsWith('//')) return ''
  const fromRoot = r.startsWith('/')
  if (fromRoot) r = r.slice(1)
  const parts = (fromRoot ? r : baseDir + r).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (p === '' || p === '.') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

function toDataUri(bytes: Uint8Array, ext: string): string {
  const mime = MIME[ext] ?? 'application/octet-stream'
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime};base64,${btoa(bin)}`
}

/** Inline `url(...)` references inside a stylesheet as data-URIs. */
function inlineCssUrls(css: string, cssDir: string, files: Record<string, Uint8Array>): string {
  return css.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g, (m, ref: string) => {
    const path = resolvePath(cssDir, ref)
    if (path && files[path]) return `url(${toDataUri(files[path], extOf(path))})`
    return m
  })
}

function readMeta(paths: string[], files: Record<string, Uint8Array>): BundleMeta {
  const meta: BundleMeta = {}
  const readme = paths.find((p) => /(^|\/)readme(\.md|\.txt)?$/i.test(p))
  if (readme) {
    const txt = strFromU8(files[readme])
    const h = txt.match(/^\s*#\s+(.+)$/m)
    if (h) meta.title = h[1].trim().slice(0, 80)
    const desc = txt
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('!['))
    if (desc) meta.description = desc.replace(/[*_`#>]/g, '').slice(0, 300)
  }
  const pkgPath = paths.find((p) => /(^|\/)package\.json$/.test(p))
  if (pkgPath) {
    try {
      const pkg = JSON.parse(strFromU8(files[pkgPath]))
      if (!meta.title && typeof pkg.name === 'string') meta.title = pkg.name.slice(0, 80)
      if (!meta.description && typeof pkg.description === 'string')
        meta.description = pkg.description.slice(0, 300)
    } catch {
      /* ignore malformed package.json */
    }
  }
  return meta
}

export async function inlineZip(file: File): Promise<InlineResult> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  } catch {
    return { ok: false, message: 'Could not read that zip — is it a valid .zip file?' }
  }

  // Real files only — drop directory entries and Mac/editor junk.
  const paths = Object.keys(files).filter(
    (p) => !p.endsWith('/') && !p.includes('__MACOSX') && !/(^|\/)\.DS_Store$/.test(p),
  )

  // Engine exports (Unity/Godot) ship huge binaries that don't inline — redirect.
  if (paths.some((p) => /\.(pck|unityweb|wasm|data)$/i.test(p))) {
    return {
      ok: false,
      message:
        'Looks like a Unity/Godot engine export — too heavy to fold in. Host it (itch.io, Netlify, GitHub Pages) and paste the link instead.',
    }
  }

  const htmls = paths.filter((p) => /\.html?$/i.test(p))
  if (htmls.length === 0) {
    const message = paths.some((p) => /(^|\/)package\.json$/.test(p))
      ? 'This looks like a source project that needs building first. Run your build, then drop the output (dist/) folder — or host it and paste the link.'
      : "Couldn't find an index.html to launch. Make sure your zip has one at the top level."
    return { ok: false, message }
  }

  // Prefer the shallowest index.html, else the shallowest html.
  const depth = (p: string) => p.split('/').length
  const entry =
    htmls
      .filter((p) => /(^|\/)index\.html?$/i.test(p))
      .sort((a, b) => depth(a) - depth(b))[0] ?? htmls.sort((a, b) => depth(a) - depth(b))[0]

  const base = dirOf(entry)
  const doc = new DOMParser().parseFromString(strFromU8(files[entry]), 'text/html')

  // 1) <link rel=stylesheet> → inline <style> (with its own url()s inlined)
  doc.querySelectorAll('link[rel="stylesheet"][href]').forEach((link) => {
    const path = resolvePath(base, link.getAttribute('href') ?? '')
    if (path && files[path]) {
      const style = doc.createElement('style')
      style.textContent = inlineCssUrls(strFromU8(files[path]), dirOf(path), files)
      link.replaceWith(style)
    }
  })

  // 2) <script src> → inline <script> (preserve type, e.g. module)
  doc.querySelectorAll('script[src]').forEach((s) => {
    const path = resolvePath(base, s.getAttribute('src') ?? '')
    if (path && files[path]) {
      const inline = doc.createElement('script')
      const type = s.getAttribute('type')
      if (type) inline.setAttribute('type', type)
      inline.textContent = strFromU8(files[path])
      s.replaceWith(inline)
    }
  })

  // 3) url()s inside any pre-existing inline <style> blocks
  doc.querySelectorAll('style').forEach((st) => {
    if (st.textContent) st.textContent = inlineCssUrls(st.textContent, base, files)
  })

  // 4) Local media → data-URIs (img/audio/video/source, plus poster)
  doc.querySelectorAll('[src], [poster]').forEach((el) => {
    for (const attr of ['src', 'poster']) {
      const ref = el.getAttribute(attr)
      if (!ref) continue
      const path = resolvePath(base, ref)
      if (path && files[path]) el.setAttribute(attr, toDataUri(files[path], extOf(path)))
    }
  })

  const html = '<!doctype html>\n' + doc.documentElement.outerHTML

  if (html.length > MAX_HTML_BYTES) {
    return {
      ok: false,
      message:
        "That's heftier than we can fold in (over ~3 MB once inlined). Trim the assets, or host it and paste a link.",
    }
  }

  return { ok: true, html, fileCount: paths.length, entry, meta: readMeta(paths, files) }
}

import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { submitGame } from '../lib/games'
import { inlineZip } from '../lib/inlineZip'
import { detectSource } from '../lib/source'

export function SubmitGame({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { user, profile } = useAuth()
  const navigate = useNavigate()

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  // One field now — code OR a URL, auto-detected. No toggle.
  const [source, setSource] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [bundleNote, setBundleNote] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Guest-first: submitting is one of the few gated actions.
  if (!user) {
    return (
      <div className="empty-state">
        <div className="empty-state__tray">🔒</div>
        <h1>Log in to serve slop</h1>
        <p>Browsing and playing are always free. Posting a game needs an account.</p>
        <p style={{ marginTop: 16 }}>
          <button type="button" className="btn btn--serve" onClick={onNeedLogin}>
            Log in
          </button>
        </p>
      </div>
    )
  }

  const kind = detectSource(source)

  const loadFile = async (file: File) => {
    setError(null)
    setNotice(null)
    const name = file.name.toLowerCase()

    // Zip → unpack + fold into one self-contained HTML (Option A).
    if (name.endsWith('.zip')) {
      setBundleNote('📦 Unpacking…')
      const res = await inlineZip(file)
      if (!res.ok) {
        setBundleNote(null)
        setNotice(res.message)
        return
      }
      setSource(res.html)
      setFileName(file.name)
      setBundleNote(
        `📦 ${file.name} — unpacked ${res.fileCount} files, folded ${
          res.entry.split('/').pop() ?? 'index.html'
        } into one HTML ✓`,
      )
      // Pre-fill from README / package.json, but never clobber what they typed.
      if (res.meta.title) setTitle((t) => (t.trim() ? t : res.meta.title!))
      if (res.meta.description) setDescription((d) => (d.trim() ? d : res.meta.description!))
      return
    }

    if (!/\.(html?|txt|js)$/.test(name)) {
      setNotice(
        "That's not an HTML game — paste your code, drop an .html file or a .zip, or paste a link.",
      )
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setSource(String(reader.result ?? ''))
      setFileName(file.name)
      setBundleNote(null)
    }
    reader.readAsText(file)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = e.dataTransfer.files
    if (!files || files.length === 0) return
    if (files.length > 1) {
      setNotice('Drop one .zip (or a single .html) — loose multi-file folders aren’t supported yet.')
      return
    }
    void loadFile(files[0])
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    if (title.trim().length < 1) {
      setError('Give your slop a title.')
      return
    }
    if (description.trim().length === 0) {
      setError('Add a description — tell players what the game is and how to play it.')
      return
    }
    if (kind === 'empty') {
      setError("Paste your game's code or a link, or drop a file.")
      return
    }

    setBusy(true)
    try {
      // Creates a private DRAFT (status defaults to 'draft'); creator previews next.
      const game = await submitGame(profile?.id ?? user.id, {
        title,
        description,
        sourceType: kind === 'url' ? 'url' : 'code',
        code: kind === 'code' ? source : '',
        externalUrl: kind === 'url' ? source.trim() : '',
      })
      navigate(`/preview/${game.slug}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit. Try again.')
      setBusy(false)
    }
  }

  return (
    <div className="submit-page">
      <h1 className="page-title">Serve slop</h1>
      <p className="page-sub">
        Paste a game your LLM made — an HTML file, a zip of the whole project, or a link to one
        you've hosted. Drag-and-drop works too. This saves a draft you can preview, test on
        your phone, and tweak before you serve it.
      </p>

      <form className="submit-form" onSubmit={(e) => void submit(e)}>
        <label className="field-label" htmlFor="g-title">
          Title
        </label>
        <input
          id="g-title"
          className="text-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          placeholder="e.g. Cursed Asteroids"
          required
        />

        <label className="field-label" htmlFor="g-description">
          Description
        </label>
        <textarea
          id="g-description"
          className="text-input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder="What is it and how do you play? e.g. “Chase the goose. Arrow keys. It gets faster.”"
          required
        />

        <label className="field-label" htmlFor="g-source">
          Your game
        </label>
        <div
          className={`slop-drop ${dragOver ? 'is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <textarea
            id="g-source"
            className="slop-drop__input code-box"
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setFileName(null)
              setBundleNote(null)
              if (notice) setNotice(null)
            }}
            spellCheck={false}
            rows={12}
            aria-label="Game code or link"
          />

          {source.trim().length === 0 && (
            <div className="slop-drop__overlay">
              <div className="slop-drop__hint">Drop your slop here</div>
              <p className="slop-drop__sub">
                Paste code, paste a link, or drop a file or .zip — we'll sort it out.
              </p>
              <button
                type="button"
                className="slop-drop__browse"
                onClick={() => fileRef.current?.click()}
              >
                or browse files
              </button>
              <div className="slop-drop__cues mono">
                <span>&lt;/&gt; code</span>
                <span>🔗 link</span>
                <span>📦 .html / .zip</span>
              </div>
            </div>
          )}

          {source.trim().length > 0 && (
            <button
              type="button"
              className="slop-drop__clear"
              onClick={() => {
                setSource('')
                setFileName(null)
                setBundleNote(null)
                setNotice(null)
              }}
              aria-label="Clear"
              title="Clear"
            >
              ✕
            </button>
          )}

          <input
            ref={fileRef}
            type="file"
            accept=".html,.htm,.txt,.js,.zip"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void loadFile(f)
              e.target.value = '' // allow re-picking the same file
            }}
          />
        </div>

        {/* Reactive detection line — the real teacher: tells you what we saw. */}
        {source.trim().length > 0 && (
          <div className={`slop-status slop-status--${kind}`}>
            {bundleNote ? (
              <span>{bundleNote}</span>
            ) : (
              <>
                {fileName && <span className="slop-status__file">📄 {fileName}</span>}
                {kind === 'url' ? (
                  <span>🔗 Link detected — we'll embed your hosted game.</span>
                ) : (
                  <span>&lt;/&gt; HTML game detected — runs in a locked-down sandbox.</span>
                )}
              </>
            )}
          </div>
        )}

        {notice && <div className="submit-notice">{notice}</div>}

        <details className="upload-faq">
          <summary>What can I upload?</summary>
          <div className="upload-faq__body">
            <p>
              <strong>Best bet:</strong> a single self-contained HTML file — CSS &amp; JS inline.
              Paste it or drop the <code>.html</code>. That's the sweet spot.
            </p>
            <p>
              <strong>A zip of the project?</strong> Drop it. We unpack it, find your{' '}
              <code>index.html</code>, and fold the CSS, JS &amp; small assets into one file for you
              — and even pull a title/description from your README.
            </p>
            <p>
              <strong>Got a link?</strong> Paste a URL to a game you've hosted (itch.io, Netlify,
              GitHub Pages…) and we'll embed it.
            </p>
            <p>
              <strong>Made with ChatGPT or Claude?</strong> They usually hand you one HTML file or a
              zip — paste or drop either.
            </p>
            <p>
              <strong>Needs a build (npm), or a Unity/Godot export?</strong> Build it first and
              upload the output, or host it and paste the link — those are too heavy to fold in.
            </p>
            <p>
              <strong>Is it safe?</strong> Your game runs in a locked-down sandbox with no access to
              your account or the site. External assets must load over https.
            </p>
          </div>
        </details>

        {error && <div className="auth-error">{error}</div>}

        <div className="submit-form__actions">
          <button type="submit" className="btn btn--serve" disabled={busy}>
            {busy ? 'Creating draft…' : 'Create draft'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => navigate('/')}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}

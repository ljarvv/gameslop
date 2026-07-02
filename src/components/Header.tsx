import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { Slopling } from './Slopling'
import { Wordmark } from './Wordmark'

export type Section = 'games' | 'creators'

interface HeaderProps {
  section: Section
  onSectionChange: (s: Section) => void
  /** Login-gated → /submit (the "Upload a game" / paste path). */
  onServeSlop: () => void
  onLoginClick: () => void
}

export function Header({ section, onSectionChange, onServeSlop, onLoginClick }: HeaderProps) {
  const { user, profile, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [createOpen, setCreateOpen] = useState(false)
  const createRef = useRef<HTMLDivElement | null>(null)

  const isHome = location.pathname === '/'
  const studioActive = location.pathname.startsWith('/studio')
  const gamesActive = isHome && section === 'games'
  const creatorsActive = isHome && section === 'creators'

  // Close the Create menu on an outside click or Escape.
  useEffect(() => {
    if (!createOpen) return
    const onDown = (e: MouseEvent) => {
      if (createRef.current && !createRef.current.contains(e.target as Node)) setCreateOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCreateOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [createOpen])

  const name =
    profile?.display_name ||
    profile?.username ||
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split('@')[0] ||
    'chef'
  const avatarUrl: string | undefined =
    profile?.avatar_url || user?.user_metadata?.avatar_url || user?.user_metadata?.picture

  // Studio is enterable without login (generation is BYOK and sandboxed); only Serve
  // gates login, so guest-first holds. Upload goes through the existing login-gated path.
  const goStudio = () => {
    setCreateOpen(false)
    navigate('/studio')
  }
  const goUpload = () => {
    setCreateOpen(false)
    onServeSlop()
  }
  const goKitchen = () => {
    setCreateOpen(false)
    if (user && profile) navigate(`/@${profile.username}`)
    else onLoginClick()
  }

  return (
    <header className="site-header">
      <style>{HEADER_CSS}</style>
      <div className="site-header__inner">
        <Link className="wordmark" to="/" aria-label="GameSlop home">
          <Slopling pose="idle" size={62} className="wordmark__slopling" />
          <Wordmark />
        </Link>

        <nav className="section-toggle" aria-label="Browse">
          <button type="button" aria-pressed={gamesActive} onClick={() => onSectionChange('games')}>
            Games
          </button>
          <button type="button" aria-pressed={creatorsActive} onClick={() => onSectionChange('creators')}>
            Creators
          </button>
          <button type="button" aria-pressed={studioActive} onClick={() => navigate('/studio')}>
            Studio
          </button>
        </nav>

        <div className="hdr-create" ref={createRef}>
          <button
            type="button"
            className="btn btn--serve hdr-create__btn"
            aria-haspopup="menu"
            aria-expanded={createOpen}
            onClick={() => setCreateOpen((o) => !o)}
          >
            + Create
            <svg
              className="hdr-create__chev"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>

          {createOpen && (
            <div className="hdr-menu" role="menu">
              <button type="button" role="menuitem" className="hdr-menu__item" onClick={goStudio}>
                <span className="hdr-menu__ic hdr-menu__ic--ai" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 16l-1.7-5L6 9.3l4.3-1.7z" />
                    <path d="M19 14l.6 1.7L21 16.3l-1.4.6L19 19l-.6-2-1.4-.6 1.4-.6z" />
                  </svg>
                </span>
                <span>
                  <b>Start in Studio</b>
                  <small>Build with AI — prompt, hot reload, live preview.</small>
                </span>
              </button>

              <button type="button" role="menuitem" className="hdr-menu__item" onClick={goUpload}>
                <span className="hdr-menu__ic hdr-menu__ic--up" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 16V4M8 8l4-4 4 4" />
                    <path d="M5 20h14" />
                  </svg>
                </span>
                <span>
                  <b>Upload a game</b>
                  <small>Already made it? Paste HTML, a .zip, or a link.</small>
                </span>
              </button>

              <div className="hdr-menu__sep" />

              <button type="button" role="menuitem" className="hdr-menu__item" onClick={goKitchen}>
                <span className="hdr-menu__ic" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                </span>
                <span>
                  <b>Continue a draft</b>
                  <small>Back to unfinished slop in your kitchen.</small>
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="account-area">
          {loading ? null : user ? (
            <Link
              className="avatar-chip"
              to={profile ? `/@${profile.username}` : '/'}
              aria-label="Your profile"
            >
              {avatarUrl ? (
                <img
                  className="avatar-chip__img"
                  src={avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="avatar-chip__fallback">{name.charAt(0).toUpperCase()}</span>
              )}
              <span className="avatar-chip__name">{name}</span>
            </Link>
          ) : (
            <button type="button" className="btn btn--ghost" onClick={onLoginClick}>
              Log in
            </button>
          )}
        </div>
      </div>
    </header>
  )
}

// Scoped here (rather than index.css) so the Studio on-ramp is self-contained; the
// "+ Create" button reuses .btn--serve, and .hdr-create takes the 'serve' grid area.
const HEADER_CSS = `
.hdr-create{grid-area:serve;position:relative;justify-self:end}
.hdr-create__btn{display:inline-flex;align-items:center;gap:6px}
.hdr-create__chev{transition:transform .15s ease}
.hdr-create__btn[aria-expanded="true"] .hdr-create__chev{transform:rotate(180deg)}
.hdr-menu{position:absolute;top:calc(100% + 8px);right:0;width:300px;z-index:40;background:#1b1f13;border:1px solid var(--border);border-radius:14px;padding:7px;box-shadow:0 24px 50px -20px rgba(0,0,0,.9)}
.hdr-menu__item{display:flex;gap:11px;align-items:flex-start;width:100%;text-align:left;background:transparent;border:0;border-radius:10px;padding:10px 11px;cursor:pointer;color:var(--text)}
.hdr-menu__item:hover{background:rgba(255,255,255,.05)}
.hdr-menu__item b{display:block;font-family:var(--font-display);font-weight:700;font-size:14px;margin-bottom:1px}
.hdr-menu__item small{display:block;font-size:12px;color:var(--text-dim);line-height:1.35}
.hdr-menu__ic{flex:0 0 34px;height:34px;border-radius:9px;display:grid;place-items:center;border:1px solid var(--border);color:var(--text-dim)}
.hdr-menu__ic--ai{background:rgba(168,85,247,.14);border-color:rgba(168,85,247,.45);color:#c9a4f7}
.hdr-menu__ic--up{background:rgba(188,210,59,.1);border-color:rgba(188,210,59,.4);color:var(--slop)}
.hdr-menu__sep{height:1px;background:var(--border);margin:5px 9px;opacity:.6}
`

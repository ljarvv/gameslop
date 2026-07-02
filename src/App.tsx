import { lazy, Suspense, useState } from 'react'
import { Link, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Header, type Section } from './components/Header'
import { AuthModal } from './components/AuthModal'
import { useAuth } from './auth/AuthProvider'
import { useBloomReveal } from './lib/useBloomReveal'
import { Home } from './pages/Home'
import { ProfilePage } from './pages/ProfilePage'
import { NotFound } from './pages/NotFound'
import { PrivacyPolicy, TermsOfService } from './pages/Legal'
import { Faq } from './pages/Faq'
import { VibecodedPage } from './pages/VibecodedPage'
import { GameDetail } from './pages/GameDetail'

// Editor/player routes are lazy: they pull in qrcode.react, fflate, and the crop/
// capture tooling — none of which the public SEO landings (home/game/genre) need.
// This keeps those heavy libs out of the initial chunk. The prerendered public routes
// stay eager so there's no loading flash over their server-rendered content.
const SubmitGame = lazy(() => import('./pages/SubmitGame').then((m) => ({ default: m.SubmitGame })))
const PreviewPage = lazy(() => import('./pages/PreviewPage').then((m) => ({ default: m.PreviewPage })))
const PlayPage = lazy(() => import('./pages/PlayPage').then((m) => ({ default: m.PlayPage })))
// GameSlop Studio (BYOK AI game-maker). Lazy like the other editor routes — it pulls
// in the provider/streaming code the public landings don't need.
const StudioPage = lazy(() => import('./pages/StudioPage').then((m) => ({ default: m.StudioPage })))
// The Studio pop-out theater — a full-window resizable preview of the local working copy.
const StudioPlayPage = lazy(() =>
  import('./pages/StudioPlayPage').then((m) => ({ default: m.StudioPlayPage })),
)
import { GenrePage } from './pages/GenrePage'

function SlugRoute({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { slug } = useParams()
  if (slug && slug.startsWith('@') && slug.length > 1) {
    return <ProfilePage handle={slug.slice(1)} key={slug} onNeedLogin={onNeedLogin} />
  }
  return <NotFound />
}

function GameDetailRoute({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { slug } = useParams()
  if (!slug) return <NotFound />
  return <GameDetail slug={slug} key={slug} onNeedLogin={onNeedLogin} />
}

function PreviewRoute({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { slug } = useParams()
  if (!slug) return <NotFound />
  return <PreviewPage slug={slug} key={slug} onNeedLogin={onNeedLogin} />
}

function PlayRoute() {
  const { slug } = useParams()
  if (!slug) return <NotFound />
  return <PlayPage slug={slug} key={slug} />
}

function GenreRoute({ onNeedLogin }: { onNeedLogin: () => void }) {
  const { slug } = useParams()
  if (!slug) return <NotFound />
  return <GenrePage slug={slug} key={slug} onNeedLogin={onNeedLogin} />
}

export default function App() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [section, setSection] = useState<Section>('games')
  const [authOpen, setAuthOpen] = useState(false)
  // Studio owns the full screen (it has its own top bar), so hide the global header
  // + footer there — otherwise the cockpit is double-chromed.
  const hideChrome = location.pathname.startsWith('/studio')

  // Reveal-on-scroll for the .bloom-seq / .bloom-in entrance across the app.
  useBloomReveal()

  const handleSectionChange = (s: Section) => {
    setSection(s)
    if (location.pathname !== '/') navigate('/')
  }

  const handleServeSlop = () => {
    // Submitting a game requires an account; browsing and playing never do.
    if (!user) {
      setAuthOpen(true)
      return
    }
    navigate('/submit')
  }

  return (
    <>
      {!hideChrome && (
        <Header
          section={section}
          onSectionChange={handleSectionChange}
          onServeSlop={handleServeSlop}
          onLoginClick={() => setAuthOpen(true)}
        />
      )}

      <main className={`main${hideChrome ? ' main--bleed' : ''}`}>
        <Suspense fallback={<div className="empty-state mono">loading…</div>}>
        <Routes>
          <Route
            path="/"
            element={<Home section={section} onNeedLogin={() => setAuthOpen(true)} />}
          />
          <Route path="/submit" element={<SubmitGame onNeedLogin={() => setAuthOpen(true)} />} />
          <Route path="/studio" element={<StudioPage onNeedLogin={() => setAuthOpen(true)} />} />
          <Route path="/play-studio" element={<StudioPlayPage />} />
          <Route
            path="/preview/:slug"
            element={<PreviewRoute onNeedLogin={() => setAuthOpen(true)} />}
          />
          <Route
            path="/g/:slug"
            element={<GameDetailRoute onNeedLogin={() => setAuthOpen(true)} />}
          />
          <Route path="/play/:slug" element={<PlayRoute />} />
          <Route
            path="/tag/:slug"
            element={<GenreRoute onNeedLogin={() => setAuthOpen(true)} />}
          />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/faq" element={<Faq />} />
          <Route path="/vibecoded" element={<VibecodedPage />} />
          <Route path="/:slug" element={<SlugRoute onNeedLogin={() => setAuthOpen(true)} />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </main>

      {!hideChrome && (
      <footer className="site-footer">
        <span style={{ color: '#bcd23b', fontWeight: 800 }}>● DEV BUILD (temp marker) ●</span>
        <span>GAMESLOP — fresh slop, served daily</span>
        <nav>
          <Link to="/faq">FAQ</Link>
          <Link to="/vibecoded">What's vibecoded?</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          {/* rel="me" links corroborate the Organization sameAs entity signal. */}
          <a href="https://x.com/gameslop_" target="_blank" rel="me noopener noreferrer">X</a>
          <a href="https://www.reddit.com/r/gameslop" target="_blank" rel="me noopener noreferrer">
            Reddit
          </a>
        </nav>
      </footer>
      )}

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  )
}

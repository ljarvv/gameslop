import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { GamePlayer } from '../components/GamePlayer'
import { DeviceBadge } from '../components/DeviceBadge'
import { FavoriteButton } from '../components/FavoriteButton'
import { VoteControl, CursedButton } from '../components/Reactions'
import { deviceFromMobileFriendly, isMobileFriendly, type DeviceOpt } from '../lib/player'
import { gameUrl } from '../lib/origin'
import { ShareModal } from '../components/ShareModal'
import { MobileCheckModal } from '../components/MobileCheckModal'
import { NotFound } from './NotFound'
import {
  addComment,
  adminSetDevice,
  adminSetStatus,
  deleteComment,
  deleteGame,
  fetchComments,
  fetchGameBySlug,
  fetchInteractions,
  fetchOpenRevision,
  getOrCreateRevision,
  recordPlay,
  recordShare,
  reportGame,
  saveNaturalSize,
  setCursed,
  setFavorite,
  setMobileVote,
  setGameStatus,
  setVote,
} from '../lib/games'
import { formatPlaytime } from '../lib/format'
import { genreName } from '../lib/genres'
import {
  isFeedSnapshotStale,
  pageKey,
  readFeedSnapshot,
  writeFeedSnapshot,
} from '../lib/feedCache'
import type { Comment, GameInteractions, GameWithCreator } from '../lib/types'

// What a game page restores instantly on return. Keyed by slug + viewer (the viewer's
// vote/cursed/favorite state is in `inter`). The running <GamePlayer> still remounts on
// the slug key — this only spares the metadata round-trips + the "loading game…" flash.
type GameSnap = {
  viewerId: string | null
  game: GameWithCreator
  inter: GameInteractions | null
  comments: Comment[]
}

function CreatorLink({ creator }: { creator: GameWithCreator['creator'] }) {
  if (!creator) return <span className="muted">unknown chef</span>
  return (
    <Link to={`/@${creator.username}`} className="creator-link">
      {creator.avatar_url && (
        <img src={creator.avatar_url} alt="" referrerPolicy="no-referrer" />
      )}
      <span>{creator.display_name || creator.username}</span>
    </Link>
  )
}

export function GameDetail({
  slug,
  onNeedLogin,
}: {
  slug: string
  onNeedLogin: () => void
}) {
  const { user, profile } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const justPublished = Boolean(
    (location.state as { justPublished?: boolean } | null)?.justPublished,
  )

  // Restore from the module cache so a return navigation (feed → game → back → game)
  // repaints instantly instead of re-running fetchGameBySlug + interactions + comments
  // and flashing "loading game…".
  const cacheKey = pageKey('game', slug, user?.id)
  const cachedSnap = readFeedSnapshot<GameSnap>(cacheKey)
  const seed =
    cachedSnap && cachedSnap.data.viewerId === (user?.id ?? null) ? cachedSnap.data : undefined

  const [game, setGame] = useState<GameWithCreator | null>(seed?.game ?? null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'notfound'>(seed ? 'ready' : 'loading')
  const [inter, setInter] = useState<GameInteractions | null>(seed?.inter ?? null)
  const [comments, setComments] = useState<Comment[]>(seed?.comments ?? [])
  const [mobileOpen, setMobileOpen] = useState(false)
  const [openRevision, setOpenRevision] = useState<{ id: string; slug: string } | null>(null)
  const [confirmDiscardEdits, setConfirmDiscardEdits] = useState(false)

  const isAdmin = profile?.is_admin ?? false
  const isOwner = user !== null && game !== null && user.id === game.creator_id

  // --- playtime tracking: count ACTIVE time only (anti-AFK), flush on leave ---
  // The game is cross-origin sandboxed, so we can't see input inside it from
  // here — instead the injected beacon posts {__gameslop_active} heartbeats and
  // we accumulate time only while visible + recently active (30s idle cutoff).
  const gameIdRef = useRef<string | null>(null)
  const sizeSavedRef = useRef(false)
  const isUrlRef = useRef(false)
  const loggablePlayRef = useRef(false) // don't log "plays" for a draft test view
  const activeMsRef = useRef(0)
  const lastTickRef = useRef(Date.now())
  const lastActivityRef = useRef(Date.now())
  // The `game` in state is CONFIRMED current — set true once it's seeded from a FRESH
  // snapshot or freshly (re)fetched. Guards the cache write so a STALE seeded game (kept
  // on screen while a refresh is in flight) is never written back paired with fresh
  // interactions if that refresh fails (e.g. the game became inaccessible mid-session and
  // fetchGameBySlug → null). Starts false; a stale hit only confirms after its refetch.
  const gameConfirmedRef = useRef(false)

  const flushPlay = useCallback(() => {
    const seconds = activeMsRef.current / 1000
    activeMsRef.current = 0
    if (seconds >= 1 && gameIdRef.current && loggablePlayRef.current) {
      void recordPlay(gameIdRef.current, user?.id ?? null, seconds)
    }
  }, [user])

  // Owner edits a live game in a private working copy (reuses one if mid-edit).
  // The original is never touched until the copy is published.
  const handleEdit = useCallback(async () => {
    if (!user || !game) return
    try {
      const rev = await getOrCreateRevision(game, user.id)
      navigate(`/preview/${rev.slug}`)
    } catch {
      /* transient — the button can be retried */
    }
  }, [user, game, navigate])

  // Throw away the pending working copy from the game page (the live game is
  // never touched).
  const handleDiscardEdits = useCallback(async () => {
    if (!openRevision) return
    try {
      await deleteGame(openRevision.id)
      setOpenRevision(null)
      setConfirmDiscardEdits(false)
    } catch {
      /* transient — leave the banner so they can retry */
    }
  }, [openRevision])

  // Load the game itself — keyed on the slug ONLY. The viewer changing (logging
  // in to vote, or an auth re-emit on tab focus) must never re-run this, because
  // setStatus('loading') unmounts the running <GamePlayer> and restarts the game.
  useEffect(() => {
    let alive = true
    const armPlay = (g: GameWithCreator) => {
      gameIdRef.current = g.id
      isUrlRef.current = g.source_type === 'url'
      loggablePlayRef.current = g.status === 'published' || g.status === 'unpublished'
      activeMsRef.current = 0
      lastTickRef.current = Date.now()
      lastActivityRef.current = Date.now()
    }
    // Cache read uses the mount-time viewer ON PURPOSE: this effect is slug-only so a
    // later sign-in never re-runs it (which would unmount + restart the running game).
    // The interactions effect below handles the viewer change.
    const snap = readFeedSnapshot<GameSnap>(pageKey('game', slug, user?.id))
    const valid = snap && snap.data.viewerId === (user?.id ?? null) ? snap : undefined
    if (valid && !isFeedSnapshotStale(valid)) {
      // Fresh hit — game already seeded into state; just (re)arm the playtime refs.
      armPlay(valid.data.game)
      gameConfirmedRef.current = true // seeded game is the cached-fresh, valid one
      return () => {
        alive = false
      }
    }
    // Miss → blank + show "loading game…"; a STALE hit keeps the seeded game on screen
    // while it refreshes underneath (no flash, no <GamePlayer> restart).
    if (!valid) {
      setStatus('loading')
      setGame(null)
    }
    void fetchGameBySlug(slug).then((g) => {
      if (!alive) return
      if (!g) {
        setStatus('notfound')
        return
      }
      setGame(g)
      setStatus('ready')
      armPlay(g)
      gameConfirmedRef.current = true // freshly fetched → safe to cache
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  // The viewer's interactions + comments. Re-fetches when the game loads or the
  // viewer changes — but never touches status/game, so the running game stays put.
  useEffect(() => {
    if (!game) return
    let alive = true
    // Skip the interactions/comments round-trips when a fresh cache snapshot for THIS
    // game + viewer already seeded them; refetch on a miss or stale entry.
    const snap = readFeedSnapshot<GameSnap>(pageKey('game', slug, user?.id))
    const fresh =
      snap &&
      snap.data.viewerId === (user?.id ?? null) &&
      snap.data.game.id === game.id &&
      !isFeedSnapshotStale(snap)
    if (!fresh) {
      void Promise.all([
        fetchInteractions(game.id, user?.id ?? null),
        fetchComments(game.id),
      ]).then(([i, c]) => {
        if (!alive) return
        setInter(i)
        setComments(c)
      })
    }
    // Owner: is there a private working copy mid-edit? (drives the Edit label.) Always
    // (re)fetched — it's cheap, owner-only, and transient, so it's never cached.
    if (user && user.id === game.creator_id) {
      void fetchOpenRevision(game.id, user.id).then((r) => {
        if (alive) setOpenRevision(r)
      })
    } else {
      setOpenRevision(null)
    }
    return () => {
      alive = false
    }
  }, [game, user, slug])

  // Keep the cache in step with the live view: once the game + interactions are loaded,
  // mirror them (and any vote/cursed/favorite/comment the viewer makes) into the
  // snapshot, so a return repaints the CURRENT state. Guards: inter !== null (don't cache
  // a half-loaded view as "fresh"), and gameConfirmedRef (don't pair a stale-but-on-screen
  // game with fresh interactions before its own refresh has confirmed it).
  useEffect(() => {
    if (!game || inter === null || !gameConfirmedRef.current) return
    writeFeedSnapshot<GameSnap>(cacheKey, {
      data: { viewerId: user?.id ?? null, game, inter, comments },
      scrollY: 0,
      savedAt: Date.now(),
    })
  }, [game, inter, comments, cacheKey, user])

  // Mark activity from in-game heartbeats and parent-side input.
  useEffect(() => {
    const mark = () => {
      lastActivityRef.current = Date.now()
    }
    const onMsg = (e: MessageEvent) => {
      if ((e.data as { __gameslop_active?: unknown } | null)?.__gameslop_active) mark()
    }
    const opts: AddEventListenerOptions = { passive: true }
    window.addEventListener('message', onMsg)
    window.addEventListener('pointerdown', mark, opts)
    window.addEventListener('keydown', mark, opts)
    return () => {
      window.removeEventListener('message', onMsg)
      window.removeEventListener('pointerdown', mark)
      window.removeEventListener('keydown', mark)
    }
  }, [])

  // Accumulate active time; flush on tab-hide and on unmount.
  useEffect(() => {
    const TICK = 2000
    const IDLE = 30000 // stop counting after 30s with no in-game input
    const id = setInterval(() => {
      const now = Date.now()
      const delta = now - lastTickRef.current
      lastTickRef.current = now
      if (delta > TICK * 1.5) return // skip hidden/throttled gaps
      if (document.visibilityState !== 'visible') return
      const recentInput = now - lastActivityRef.current <= IDLE
      // URL games can't post heartbeats (cross-origin); fall back to focused time.
      const urlFocused = isUrlRef.current && document.hasFocus()
      if (recentInput || urlFocused) activeMsRef.current += delta
    }, TICK)

    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPlay()
      else lastTickRef.current = Date.now() // don't count the away gap on return
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onHide)
      flushPlay()
    }
  }, [flushPlay])

  useEffect(() => {
    if (game) document.title = `${game.title} — GAMESLOP`
    return () => {
      document.title = 'GAMESLOP — fresh slop, served daily'
    }
  }, [game])

  if (status === 'notfound') return <NotFound />
  if (status === 'loading' || !game) return <div className="empty-state mono">loading game…</div>

  const requireLogin = (): boolean => {
    if (!user) {
      onNeedLogin()
      return false
    }
    return true
  }

  const handleVote = async (dir: -1 | 1) => {
    if (!requireLogin() || !inter || !user) return
    const next = inter.userVote === dir ? 0 : dir
    const delta = next - inter.userVote
    setInter({ ...inter, userVote: next, score: inter.score + delta })
    await setVote(game.id, user.id, next)
  }

  const handleCursed = async () => {
    if (!requireLogin() || !inter || !user) return
    const on = !inter.userCursed
    setInter({
      ...inter,
      userCursed: on,
      cursedCount: inter.cursedCount + (on ? 1 : -1),
    })
    await setCursed(game.id, user.id, on)
  }

  const handleFavorite = async () => {
    if (!requireLogin() || !inter || !user) return
    const on = !inter.userFavorited
    setInter({
      ...inter,
      userFavorited: on,
      favoriteCount: inter.favoriteCount + (on ? 1 : -1),
    })
    await setFavorite(game.id, user.id, on)
  }

  const handleMobileVote = async (next: boolean | null) => {
    if (!requireLogin() || !inter || !user) return
    if (inter.userMobileVote === next) return
    const prev = inter.userMobileVote
    let mobileWorks = inter.mobileWorks
    let mobileBroken = inter.mobileBroken
    if (prev === true) mobileWorks--
    else if (prev === false) mobileBroken--
    if (next === true) mobileWorks++
    else if (next === false) mobileBroken++
    setInter({ ...inter, userMobileVote: next, mobileWorks, mobileBroken })
    await setMobileVote(game.id, user.id, next)
  }

  // Admin backstop: flip the stored mobile-friendly flag when the community
  // poll shows the creator's claim is wrong. Admins moderate metadata only —
  // never a creator's authored title/description/code.
  const handleAdminDevice = async () => {
    const next = deviceFromMobileFriendly(!isMobileFriendly(game.device_optimization))
    try {
      await adminSetDevice(game.id, next)
      setGame({ ...game, device_optimization: next })
    } catch {
      /* transient — the button can be retried */
    }
  }

  const handleDelete = async () => {
    await deleteGame(game.id)
    navigate(`/@${game.creator?.username ?? ''}`)
  }

  // Every state cue shares one spot above the frame: the lifecycle banner and the
  // owner's unserved-edits banner can both apply (e.g. an unlisted game with pending
  // edits → red + gold stacked), so they're rendered together rather than scattered.
  const hasOwnerEdits = isOwner && openRevision !== null
  const hasNotices =
    hasOwnerEdits ||
    game.status === 'draft' ||
    game.status === 'unpublished' ||
    game.status === 'removed'

  return (
    <div className="game-detail">
      {justPublished && (
        <div className="status-banner status-banner--success">
          Your slop has entered the arena. 🎉
        </div>
      )}

      {/* STATE NOTICES — lifecycle status (red) on top, the owner's unserved-edits
          cue (gold) flush against the frame, so that frame reads as "the live/old
          version" the edit banner is talking about. */}
      {hasNotices && (
        <div className="game-notices">
          {game.status === 'draft' && (
            <div className="status-banner">
              🧪 <strong>Draft</strong> — not served yet. Anyone with this link can play it; it
              won't show in any feed.{' '}
              {isOwner && <Link to={`/preview/${game.slug}`}>Continue editing →</Link>}
              {isOwner && game.source_type === 'code' && (
                <>
                  {' · '}
                  <Link to={`/studio?game=${game.slug}`}>Edit in Studio →</Link>
                </>
              )}
            </div>
          )}
          {game.status === 'unpublished' && (
            <div className="status-banner">
              <strong>Unlisted</strong> — hidden from feeds, leaderboards and search, but fully
              live: anyone with this link can play it, and plays and votes still count.
            </div>
          )}
          {game.status === 'removed' && (
            <div className="status-banner">
              <strong>Removed</strong> by a moderator — only you and admins can see this.
            </div>
          )}
          {hasOwnerEdits && openRevision && (
            <div className="edit-banner">
              <span className="edit-banner__text">
                ✏️ You have edits you haven't served yet — your live version keeps showing until
                you serve them.
              </span>
              <div className="edit-banner__actions">
                <button
                  type="button"
                  className="btn btn--serve"
                  onClick={() => navigate(`/preview/${openRevision.slug}`)}
                >
                  Continue editing
                </button>
                {confirmDiscardEdits ? (
                  <span className="ab-confirm">
                    <button
                      type="button"
                      className="btn btn--danger"
                      onClick={() => void handleDiscardEdits()}
                    >
                      Discard them?
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setConfirmDiscardEdits(false)}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn--ghost btn--danger-text"
                    onClick={() => setConfirmDiscardEdits(true)}
                  >
                    Discard
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* HERO — the play area, sized to the creator's chosen player size */}
      <section className="play-hero">
        <GamePlayer
          game={game}
          sizeMode={game.best_player_size ?? 'auto_fit'}
          canPlay={game.status !== 'removed' || isOwner || isAdmin}
          onMeasure={(w, h) => {
            // Backfill an older game's size once, so the next play fits instantly.
            if (sizeSavedRef.current || (game.natural_width && game.natural_height)) return
            sizeSavedRef.current = true
            void saveNaturalSize(game.id, w, h)
          }}
        />
      </section>

      <div className="game-detail__head">
        <div>
          <h1 className="page-title">{game.title}</h1>
          <div className="byline">
            by <CreatorLink creator={game.creator} /> ·{' '}
            <span className="mono">⏱ {formatPlaytime(inter?.playtimeSeconds ?? 0)}</span>
            {' · '}
            <span className="mono">{inter?.playCount ?? 0} plays</span>
            {isMobileFriendly(game.device_optimization) && (
              <>
                {' · '}
                <DeviceBadge
                  device={game.device_optimization}
                  full
                  works={inter?.mobileWorks ?? 0}
                  broken={inter?.mobileBroken ?? 0}
                  onClick={() => setMobileOpen(true)}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* ACTION BAR — hidden on a draft preview (it's not public yet, so there's
          nothing to vote/comment on; the creator manages it from the draft page). */}
      {game.status !== 'draft' && (
        <ActionBar
          inter={inter}
          onVote={handleVote}
          onCursed={handleCursed}
          onFavorite={handleFavorite}
          slug={game.slug}
          title={game.title}
          gameId={game.id}
          reporterId={user?.id ?? null}
          onNeedLogin={onNeedLogin}
          isAdmin={isAdmin}
          gameStatus={game.status}
          onModerate={async (s) => {
            await adminSetStatus(game.id, s)
            setGame({ ...game, status: s })
          }}
          isOwner={isOwner}
          onEdit={handleEdit}
          onEditInStudio={
            game.source_type === 'code' ? () => navigate(`/studio?game=${game.slug}`) : null
          }
          onRemixInStudio={
            // Remix is for EVERYONE (it forks a copy into the clicker's own kitchen) — the
            // same access rule as playing: any code game you can play, except removed ones,
            // which only their owner may salvage. Signed-out clicks land on Studio's login
            // gate and resume after (the door stash).
            game.source_type === 'code' && (game.status !== 'removed' || isOwner)
              ? () => navigate(`/studio?remix=${game.slug}`)
              : null
          }
          hasOpenRevision={openRevision !== null}
          onDelete={handleDelete}
          onSetStatus={async (s) => {
            await setGameStatus(game.id, s)
            setGame({ ...game, status: s })
          }}
          device={game.device_optimization}
          onSetDevice={() => void handleAdminDevice()}
        />
      )}

      {/* DESCRIPTION */}
      {game.description && <Description text={game.description} />}

      {/* GENRES — internal links to the genre landing pages */}
      {game.genres && game.genres.length > 0 && (
        <div className="game-detail__genres">
          {game.genres.map((slug) => (
            <Link key={slug} to={`/tag/${slug}`} className="genre-tag">
              {genreName(slug)}
            </Link>
          ))}
        </div>
      )}

      {/* COMMENTS */}
      {game.status !== 'draft' && (
        <CommentSection
          gameId={game.id}
          comments={comments}
          setComments={setComments}
          onNeedLogin={onNeedLogin}
          canModerate={isAdmin}
        />
      )}

      <p className="back-link">
        <Link to="/">← back to the cafeteria</Link>
      </p>

      {mobileOpen && (
        <MobileCheckModal
          url={gameUrl(game.slug)}
          title={game.title}
          claim={isMobileFriendly(game.device_optimization)}
          works={inter?.mobileWorks ?? 0}
          broken={inter?.mobileBroken ?? 0}
          userVote={inter?.userMobileVote ?? null}
          onVote={(next) => void handleMobileVote(next)}
          onClose={() => setMobileOpen(false)}
        />
      )}
    </div>
  )
}

function ActionBar({
  inter,
  onVote,
  onCursed,
  onFavorite,
  slug,
  title,
  gameId,
  reporterId,
  onNeedLogin,
  isAdmin,
  gameStatus,
  onModerate,
  isOwner,
  onEdit,
  onEditInStudio,
  onRemixInStudio,
  hasOpenRevision,
  onDelete,
  onSetStatus,
  device,
  onSetDevice,
}: {
  inter: GameInteractions | null
  onVote: (dir: -1 | 1) => void
  onCursed: () => void
  onFavorite: () => void
  slug: string
  title: string
  gameId: string
  reporterId: string | null
  onNeedLogin: () => void
  isAdmin: boolean
  gameStatus: string
  onModerate: (s: 'published' | 'removed') => Promise<void>
  isOwner: boolean
  onEdit: () => void
  /** OWNER-ONLY: opens the game's kitchen project in Studio (null = not a code game). */
  onEditInStudio: (() => void) | null
  /** EVERYONE: forks the game into the viewer's own brand-new kitchen project
   *  (null = not a code game / not remixable). */
  onRemixInStudio: (() => void) | null
  hasOpenRevision: boolean
  onDelete: () => Promise<void>
  onSetStatus: (s: 'published' | 'unpublished') => Promise<void>
  device: DeviceOpt | null
  onSetDevice: () => void
}) {
  const [shareOpen, setShareOpen] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  return (
    <>
      <div className="action-bar">
        {/* Vote + curse stay one no-wrap cluster (like the feed deck's
            .feed-card__reacts), fenced by the same soft divider — so the bar can
            wrap as a whole without the 1px divider dangling at a wrap point. */}
        <div className="ab-reacts">
          <VoteControl
            score={inter?.score ?? 0}
            userVote={inter?.userVote ?? 0}
            onVote={onVote}
          />
          <span className="react-divider" aria-hidden="true" />
          <CursedButton
            count={inter?.cursedCount ?? 0}
            active={Boolean(inter?.userCursed)}
            onClick={onCursed}
            label="Cursed"
          />
        </div>

        <FavoriteButton favorited={Boolean(inter?.userFavorited)} onClick={onFavorite} label="Favorite" />

        <button type="button" className="btn btn--ghost" onClick={() => setShareOpen(true)}>
          Share
        </button>

        {/* "Open in new tab" lives on the player frame itself now (the pop-out
            control next to Fullscreen in GamePlayer), so it's no longer a social
            action-bar item — keeps this row purely social/utility. */}
        <button
          type="button"
          className="btn btn--ghost report-btn"
          onClick={() => {
            if (!reporterId) {
              onNeedLogin()
              return
            }
            setReporting(true)
          }}
        >
          ⚑ Report
        </button>

        {/* Remix is a PUBLIC action — every playable code game is a "make your own" door.
            Studio handles the login gate + resume for signed-out clickers. */}
        {onRemixInStudio && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onRemixInStudio}
            title="Fork a copy of this game into your own Studio kitchen — the original stays untouched"
          >
            ⑂ Remix in Studio
          </button>
        )}

        {/* Right side = the creator's own controls (or admin moderation). */}
        {(isOwner || isAdmin) && (
          <div className="action-bar__manage">
            {/* Creator: edit fields (in a private working copy), unlist / relist,
                delete your own game */}
            {isOwner && (gameStatus === 'published' || gameStatus === 'unpublished') && (
              <button type="button" className="btn" onClick={() => void onEdit()}>
                {hasOpenRevision ? '✎ Continue editing' : '✎ Edit'}
              </button>
            )}
            {isOwner &&
              onEditInStudio &&
              (gameStatus === 'published' || gameStatus === 'unpublished') && (
                <button
                  type="button"
                  className="btn"
                  onClick={onEditInStudio}
                  title="Keep working on THIS game — reopens its kitchen project, same history"
                >
                  ✨ Edit in Studio
                </button>
              )}
            {isOwner && gameStatus === 'published' && (
              <button type="button" className="btn" onClick={() => void onSetStatus('unpublished')}>
                Unlist
              </button>
            )}
            {isOwner && gameStatus === 'unpublished' && (
              <button
                type="button"
                className="btn btn--serve"
                onClick={() => void onSetStatus('published')}
              >
                Relist
              </button>
            )}
            {isOwner &&
              (gameStatus === 'unpublished' || gameStatus === 'removed') &&
              (confirmDelete ? (
                <span className="ab-confirm">
                  <button
                    type="button"
                    className="btn btn--danger"
                    disabled={deleting}
                    onClick={() => {
                      setDeleting(true)
                      void onDelete()
                    }}
                  >
                    {deleting ? 'Tossing…' : 'Delete for good?'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Keep it
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn--ghost btn--danger-text"
                  onClick={() => setConfirmDelete(true)}
                >
                  🗑 Delete
                </button>
              ))}

            {/* Admin moderation — only on other people's games */}
            {isAdmin && !isOwner && (
              <>
                <span className="admin-tag mono">admin</span>
                <button
                  type="button"
                  className="btn"
                  onClick={onSetDevice}
                  title="Correct the mobile-friendly flag (the community poll is the signal)"
                >
                  {isMobileFriendly(device) ? '🖥 Mark desktop-only' : '📱 Mark mobile-friendly'}
                </button>
                {gameStatus === 'removed' ? (
                  <button type="button" className="btn" onClick={() => void onModerate('published')}>
                    Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() => void onModerate('removed')}
                  >
                    Remove
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {shareOpen && (
        <ShareModal
          url={`${window.location.origin}/g/${slug}`}
          title={title}
          onClose={() => setShareOpen(false)}
          onShare={(channel) => void recordShare(gameId, reporterId, channel)}
        />
      )}

      {reporting && reporterId && (
        <ReportDialog
          gameId={gameId}
          reporterId={reporterId}
          onClose={() => setReporting(false)}
        />
      )}
    </>
  )
}

function ReportDialog({
  gameId,
  reporterId,
  onClose,
}: {
  gameId: string
  reporterId: string
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    await reportGame(gameId, reporterId, reason)
    setBusy(false)
    setSent(true)
    setTimeout(onClose, 1400)
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="auth-modal" role="dialog" aria-modal="true" aria-label="Report game">
        <button type="button" className="auth-modal__close" onClick={onClose} aria-label="Close">
          ×
        </button>
        {sent ? (
          <div className="auth-success">
            <div className="big">Thanks 🫡</div>
            <p className="auth-modal__sub">An admin will take a look.</p>
          </div>
        ) : (
          <>
            <h2>Report this game</h2>
            <p className="auth-modal__sub">What's wrong with it? (optional)</p>
            <form onSubmit={(e) => void submit(e)}>
              <textarea
                className="text-input"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Broken, offensive, stolen, malware…"
              />
              <button type="submit" className="btn btn--block btn--danger" disabled={busy}>
                {busy ? 'Sending…' : 'Submit report'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}

function Description({ text }: { text: string }) {
  return (
    <section className="description">
      <h2 className="section-heading">Description</h2>
      <p className="description__body">{text}</p>
    </section>
  )
}

function CommentSection({
  gameId,
  comments,
  setComments,
  onNeedLogin,
  canModerate,
}: {
  gameId: string
  comments: Comment[]
  setComments: (c: Comment[]) => void
  onNeedLogin: () => void
  canModerate: boolean
}) {
  const { user, profile } = useAuth()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) {
      onNeedLogin()
      return
    }
    if (!body.trim()) return
    setBusy(true)
    try {
      await addComment(gameId, user.id, body)
      setBody('')
      setComments(await fetchComments(gameId))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    await deleteComment(id)
    setComments(comments.filter((c) => c.id !== id))
  }

  return (
    <section className="comments">
      <h2 className="section-heading">
        Comments <span className="mono-count">({comments.length})</span>
      </h2>

      <form className="comment-form" onSubmit={(e) => void submit(e)}>
        <textarea
          className="text-input"
          rows={2}
          maxLength={2000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={user ? 'Add a comment…' : 'Log in to comment'}
          onFocus={() => !user && onNeedLogin()}
        />
        <button type="submit" className="btn btn--serve" disabled={busy || !body.trim()}>
          Post
        </button>
      </form>

      {comments.length === 0 ? (
        <p className="muted">No comments yet. Be the first to judge the slop.</p>
      ) : (
        <ul className="comment-list">
          {comments.map((c) => (
            <li key={c.id} className="comment">
              <Link to={`/@${c.author?.username ?? ''}`} className="comment__author">
                {c.author?.avatar_url && (
                  <img src={c.author.avatar_url} alt="" referrerPolicy="no-referrer" />
                )}
                <span>{c.author?.display_name || c.author?.username || 'chef'}</span>
              </Link>
              <p className="comment__body">{c.body}</p>
              {(canModerate || c.author_id === profile?.id) && (
                <button
                  type="button"
                  className="comment__delete"
                  onClick={() => void remove(c.id)}
                  aria-label="Delete comment"
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

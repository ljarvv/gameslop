import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { invalidateFeedSnapshots } from '../lib/feedCache'
import type { Profile } from '../lib/types'

type OAuthProvider = 'discord' | 'google'

interface AuthContextValue {
  session: Session | null
  user: User | null
  /** The signed-in user's own profile row (null while logged out or loading). */
  profile: Profile | null
  loading: boolean
  configured: boolean
  signInWithOAuth: (provider: OAuthProvider) => Promise<void>
  signInWithMagicLink: (email: string) => Promise<void>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const syncedFromMetaRef = useRef(false)

  const loadProfile = useCallback(async (user: User | null) => {
    if (!supabase || !user) {
      setProfile(null)
      return
    }
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()
    if (!data) {
      setProfile(null)
      return
    }

    // One-time self-heal: profiles created before an OAuth identity was
    // linked may be missing the avatar/display name that provider now offers.
    let row = data as Profile
    if (!syncedFromMetaRef.current) {
      syncedFromMetaRef.current = true
      const meta = user.user_metadata ?? {}
      const patch: Partial<Profile> = {}
      const metaAvatar = meta.avatar_url || meta.picture
      const metaName = meta.full_name || meta.name || meta.user_name
      if (!row.avatar_url && metaAvatar) patch.avatar_url = metaAvatar
      if (!row.display_name && metaName) patch.display_name = metaName
      if (Object.keys(patch).length > 0) {
        const { data: updated } = await supabase
          .from('profiles')
          .update(patch)
          .eq('id', user.id)
          .select()
          .maybeSingle()
        if (updated) row = updated as Profile
      }
    }
    setProfile(row)
  }, [])

  useEffect(() => {
    if (!supabase) return

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
      void loadProfile(data.session?.user ?? null)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession((prev) => {
        if (prev?.user?.id !== newSession?.user?.id) {
          void loadProfile(newSession?.user ?? null)
          // Cached feeds hold per-viewer interaction state (votes/cursed/favorited); on a real
          // identity change it's now wrong, so drop the snapshots and let the next visit refetch.
          invalidateFeedSnapshots()
        }
        return newSession
      })
    })

    return () => subscription.unsubscribe()
  }, [loadProfile])

  // Stable `user` reference: only a new object when the user id actually
  // changes. supabase-js re-emits SIGNED_IN/TOKEN_REFRESHED on every tab focus,
  // each with a fresh session/user object — without this, that churn would
  // invalidate every callback keyed on `user` (e.g. re-mounting a running game).
  const user = useMemo(() => session?.user ?? null, [session?.user?.id])

  const refreshProfile = useCallback(async () => {
    await loadProfile(session?.user ?? null)
  }, [loadProfile, session])

  const signInWithOAuth = useCallback(async (provider: OAuthProvider) => {
    if (!supabase) throw new Error('Supabase is not configured yet')
    const { error } = await supabase.auth.signInWithOAuth({
      // Return to the page the user logged in FROM (e.g. /studio), not the homepage.
      // (Supabase must allow this path — add a wildcard like `<origin>/**` to the
      // project's Auth → URL Configuration → Redirect URLs.)
      provider,
      options: { redirectTo: window.location.origin + window.location.pathname },
    })
    if (error) throw error
  }, [])

  const signInWithMagicLink = useCallback(async (email: string) => {
    if (!supabase) throw new Error('Supabase is not configured yet')
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    })
    if (error) throw error
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    await supabase.auth.signOut()
    setProfile(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        loading,
        configured: isSupabaseConfigured,
        signInWithOAuth,
        signInWithMagicLink,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

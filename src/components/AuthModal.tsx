import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { Modal } from './Modal'

interface AuthModalProps {
  open: boolean
  onClose: () => void
}

export function AuthModal({ open, onClose }: AuthModalProps) {
  const { configured, signInWithOAuth, signInWithMagicLink } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState<'discord' | 'google' | 'email' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [magicLinkSent, setMagicLinkSent] = useState(false)

  if (!open) return null

  const oauth = async (provider: 'discord' | 'google') => {
    setError(null)
    setBusy(provider)
    try {
      await signInWithOAuth(provider)
      // page redirects to the provider; no need to reset state
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setBusy(null)
    }
  }

  const sendMagicLink = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy('email')
    try {
      await signInWithMagicLink(email.trim())
      setMagicLinkSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal onClose={onClose} label="Log in to GAMESLOP" className="auth-modal">
        {magicLinkSent ? (
          <div className="auth-success">
            <div className="big">Order up 🍳</div>
            <p className="auth-modal__sub">
              We sent a magic link to <strong>{email}</strong>. Click it and you're in.
            </p>
            <button type="button" className="btn btn--block" onClick={onClose}>
              Done
            </button>
          </div>
        ) : (
          <>
            <h2>Grab a tray</h2>
            <p className="auth-modal__sub">
              You can browse and play without an account. Log in to vote, comment, and serve your
              own slop.
            </p>

            {!configured ? (
              <div className="config-warning">
                Supabase isn't configured yet. Add <code>VITE_SUPABASE_URL</code> and{' '}
                <code>VITE_SUPABASE_ANON_KEY</code> to <code>.env.local</code>, then restart the
                dev server.
              </div>
            ) : (
              <>
                <div className="auth-modal__stack">
                  <button
                    type="button"
                    className="btn btn--block btn--discord"
                    disabled={busy !== null}
                    onClick={() => void oauth('discord')}
                  >
                    {busy === 'discord' ? 'Heading to Discord…' : 'Continue with Discord'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--block btn--google"
                    disabled={busy !== null}
                    onClick={() => void oauth('google')}
                  >
                    {busy === 'google' ? 'Heading to Google…' : 'Continue with Google'}
                  </button>
                </div>

                <div className="auth-divider">or</div>

                <form onSubmit={(e) => void sendMagicLink(e)}>
                  <label className="field-label" htmlFor="auth-email">
                    Email magic link
                  </label>
                  <div className="auth-modal__stack">
                    <input
                      id="auth-email"
                      className="text-input"
                      type="email"
                      required
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={busy !== null}
                    />
                    <button
                      type="submit"
                      className="btn btn--block"
                      disabled={busy !== null || !email.trim()}
                    >
                      {busy === 'email' ? 'Sending…' : 'Send magic link'}
                    </button>
                  </div>
                </form>
              </>
            )}

            {error && <div className="auth-error">{error}</div>}

            <p className="auth-note">No signup wall here — playing is always free-range.</p>
          </>
        )}
    </Modal>
  )
}

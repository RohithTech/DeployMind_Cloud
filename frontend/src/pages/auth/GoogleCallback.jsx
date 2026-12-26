import { useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AuthLoader } from '@/components/auth/AuthLoader'
import { initializeSession } from '@/services/session.service'
import { getSafeReturnPath } from '@/utils/authError'

/**
 * Dedicated frontend landing route for backend-managed Google OAuth callbacks.
 *
 * Security invariants:
 * - Never authenticates based on URL query parameters alone.
 * - Confirms the session strictly via backend /auth/refresh + /auth/me using HttpOnly cookies.
 * - Access tokens stay strictly in memory (never localStorage/sessionStorage).
 * - Deduplicates StrictMode double-effects with a ref guard + sharedInitPromise.
 */
export const GoogleCallback = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const startedRef = useRef(false)

  useEffect(() => {
    if (startedRef.current) {
      return
    }
    startedRef.current = true

    const returnTo = getSafeReturnPath(searchParams.get('returnTo'), '/dashboard')

    const completeSignIn = async () => {
      const sessionState = await initializeSession({ force: true })

      if (sessionState.authStatus === 'authenticated' && sessionState.user) {
        toast.dismiss()
        toast.success('Signed in with Google', {
          description: `Welcome back, ${sessionState.user.name || 'user'}.`,
        })
        navigate(returnTo, { replace: true })
        return
      }

      navigate('/login?oauthError=GOOGLE_AUTH_FAILED', { replace: true })
    }

    completeSignIn()
  }, [navigate, searchParams])

  return <AuthLoader message="Completing Google sign-in..." />
}

export default GoogleCallback

import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { AuthLoader } from '@/components/auth/AuthLoader'
import { useAuth } from '@/hooks/useAuth'
import { initializeSession } from '@/services/session.service'
import { getSafeReturnPath } from '@/utils/authError'

/**
 * Guards authenticated application routes on the client side.
 * Note: Real authorization is always enforced by backend middleware.
 */
export const ProtectedRoute = () => {
  const location = useLocation()
  const { isInitializing, isAuthenticated, isUnavailable, sessionError } = useAuth()

  if (isInitializing) {
    return <AuthLoader message="Restoring your session..." />
  }

  if (isUnavailable) {
    return (
      <AuthLoader
        state="unavailable"
        errorMessage={sessionError}
        onRetry={() => {
          initializeSession({ force: true })
        }}
      />
    )
  }

  if (!isAuthenticated) {
    const requestedPath = `${location.pathname}${location.search}${location.hash}`
    const safeFrom = getSafeReturnPath(requestedPath, '')
    return (
      <Navigate
        to="/login"
        replace
        state={safeFrom ? { from: safeFrom } : undefined}
      />
    )
  }

  return <Outlet />
}

import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom'
import { AuthLoader } from '@/components/auth/AuthLoader'
import { useAuth } from '@/hooks/useAuth'
import { getSafeReturnPath } from '@/utils/authError'

/**
 * Redirects verified authenticated users away from Login / Register pages.
 * Forwards parent AuthLayout outlet context (e.g., in-memory email prefill).
 */
export const GuestRoute = () => {
  const location = useLocation()
  const outletContext = useOutletContext()
  const { isInitializing, isAuthenticated } = useAuth()

  if (isInitializing) {
    return <AuthLoader message="Checking your session..." />
  }

  if (isAuthenticated) {
    const destination = getSafeReturnPath(location.state?.from, '/dashboard')
    return <Navigate to={destination} replace />
  }

  return <Outlet context={outletContext} />
}

import { useAuthStore } from '@/store/authStore'

export const useAuth = () => {
  const user = useAuthStore((state) => state.user)
  const accessToken = useAuthStore((state) => state.accessToken)
  const authStatus = useAuthStore((state) => state.authStatus)
  const sessionError = useAuthStore((state) => state.sessionError)
  const hadAuthenticatedSession = useAuthStore(
    (state) => state.hadAuthenticatedSession
  )
  const logoutUnconfirmed = useAuthStore((state) => state.logoutUnconfirmed)
  const setSession = useAuthStore((state) => state.setSession)
  const setUser = useAuthStore((state) => state.setUser)
  const clearSession = useAuthStore((state) => state.clearSession)

  return {
    user,
    accessToken,
    authStatus,
    sessionError,
    hadAuthenticatedSession,
    logoutUnconfirmed,
    isInitializing: authStatus === 'initializing',
    isUnavailable: authStatus === 'unavailable',
    isAuthenticated:
      authStatus === 'authenticated' && Boolean(user && accessToken),
    setSession,
    setUser,
    clearSession,
  }
}

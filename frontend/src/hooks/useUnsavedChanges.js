import { useCallback, useEffect } from 'react'
import { useBlocker } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'

const AUTH_ROUTE_PATHS = new Set([
  '/login',
  '/register',
  '/forgot-password',
  '/verify-otp',
  '/reset-password',
])

const isBypassedAuthRedirect = (nextLocation) => {
  if (useAuthStore.getState().authStatus !== 'authenticated') {
    return true
  }
  const pathname = nextLocation?.pathname || ''
  return AUTH_ROUTE_PATHS.has(pathname)
}

/**
 * Reusable unsaved-changes protection for React Router data routers.
 *
 * - Blocks internal navigation (Sidebar, Navbar, Global Search, links, Back/Forward)
 *   via useBlocker while unsaved work exists.
 * - Registers a browser-native beforeunload warning only while unsaved work exists.
 * - Never blocks logout, session expiration, forced authentication redirects,
 *   or explicitly allowed transitions (e.g. after confirmed save).
 */
export const useUnsavedChanges = ({
  isDirty = false,
  allowNavigationRef = null,
  shouldBypass = null,
}) => {
  const shouldBlock = useCallback(
    ({ currentLocation, nextLocation }) => {
      if (!isDirty) return false
      if (allowNavigationRef?.current) return false
      if (isBypassedAuthRedirect(nextLocation)) return false
      if (typeof shouldBypass === 'function' && shouldBypass({ currentLocation, nextLocation })) {
        return false
      }

      return (
        currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search ||
        currentLocation.hash !== nextLocation.hash
      )
    },
    [allowNavigationRef, isDirty, shouldBypass]
  )

  const blocker = useBlocker(shouldBlock)

  // Native refresh / tab close warning only while unsaved work is active
  useEffect(() => {
    if (!isDirty) return undefined

    const handleBeforeUnload = (event) => {
      if (allowNavigationRef?.current) return
      if (useAuthStore.getState().authStatus !== 'authenticated') return
      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [allowNavigationRef, isDirty])

  const stayHere = useCallback(() => {
    if (blocker.state === 'blocked') {
      blocker.reset()
    }
  }, [blocker])

  const leavePage = useCallback(() => {
    if (blocker.state === 'blocked') {
      blocker.proceed()
    }
  }, [blocker])

  return {
    blocker,
    isBlocked: blocker.state === 'blocked',
    stayHere,
    leavePage,
  }
}

import axios from 'axios'
import { toast } from 'sonner'
import {
  broadcastAuthEvent,
  runWithRefreshLock,
} from '@/services/sessionSync'
import { useAuthStore } from '@/store/authStore'
import { normalizeAuthError } from '@/utils/authError'

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:5000/api'
const DEFAULT_TIMEOUT_MS = 15000

const normalizeApiBaseUrl = (raw) => {
  const candidate =
    typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_API_BASE_URL
  return candidate.replace(/\/+$/, '').replace(/(\/api)+$/i, '/api')
}

export const API_BASE_URL = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL)

/**
 * Separate Axios client with ZERO interceptors used exclusively for
 * /auth/refresh, bootstrap /auth/me, and /auth/logout to prevent recursion.
 */
export const refreshClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: DEFAULT_TIMEOUT_MS,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
  },
})

let sharedRefreshPromise = null
let sharedInitPromise = null
let isLoggingOut = false
let activeSessionController = new AbortController()
let queryClientRef = null

export const getSessionAbortSignal = () => activeSessionController.signal

export const registerQueryClient = (queryClient) => {
  queryClientRef = queryClient
}

const clearUserScopedCache = () => {
  if (queryClientRef) {
    queryClientRef.cancelQueries()
    queryClientRef.clear()
  }
}

export const resetSessionAbortController = () => {
  activeSessionController.abort()
  activeSessionController = new AbortController()
}

export const invalidateSession = ({
  notify = false,
  message,
  broadcast = false,
  eventType = 'SESSION_REVOKED',
  logoutUnconfirmed = false,
} = {}) => {
  const { authStatus, hadAuthenticatedSession, accessToken } = useAuthStore.getState()
  if (authStatus === 'unauthenticated' && !accessToken && !logoutUnconfirmed) {
    return
  }

  const shouldNotify = notify && hadAuthenticatedSession
  resetSessionAbortController()
  clearUserScopedCache()
  useAuthStore.getState().clearSession({
    expired: shouldNotify,
    logoutUnconfirmed,
  })

  if (broadcast) {
    broadcastAuthEvent(eventType)
  }

  if (shouldNotify) {
    toast.dismiss()
    toast.error('Session expired', {
      description: message || 'Please sign in again to continue.',
    })
  }
}

/**
 * Handles non-sensitive session events received from other same-origin tabs.
 */
export const handleRemoteAuthEvent = (event) => {
  if (!event || typeof event.type !== 'string') return

  if (event.type === 'LOGOUT' || event.type === 'SESSION_REVOKED') {
    const hadSession =
      useAuthStore.getState().authStatus === 'authenticated' ||
      Boolean(useAuthStore.getState().accessToken)
    if (!hadSession) return

    resetSessionAbortController()
    clearUserScopedCache()
    useAuthStore.getState().clearSession({ expired: false })

    toast.dismiss()
    toast.info(
      event.type === 'LOGOUT'
        ? 'You were signed out in another tab.'
        : 'Your session ended in another tab.'
    )
  }
}

const isTransientConnectivityError = (normalized) => {
  return (
    normalized.status === 0 ||
    normalized.status === 429 ||
    normalized.status >= 500 ||
    normalized.code === 'REQUEST_TIMEOUT' ||
    normalized.code === 'NETWORK_ERROR'
  )
}

const isDefinitiveSessionEndError = (normalized) => {
  return normalized.status === 401 || normalized.code === 'ACCOUNT_INACTIVE'
}

/**
 * Concurrency-safe access token renewal using the HttpOnly refresh cookie.
 * - Single shared promise per tab (in-tab deduplication).
 * - Web Locks API serializes rotation across same-origin tabs when supported.
 * - Respects isLoggingOut & sessionVersion so stale refreshes cannot undo logout.
 */
export const refreshSessionToken = async () => {
  if (isLoggingOut || useAuthStore.getState().logoutUnconfirmed) {
    throw {
      isNormalizedAuthError: true,
      status: 401,
      code: 'LOGOUT_IN_PROGRESS',
      field: null,
      message: 'Session ended.',
    }
  }

  if (sharedRefreshPromise) {
    return sharedRefreshPromise
  }

  const versionAtStart = useAuthStore.getState().sessionVersion

  sharedRefreshPromise = runWithRefreshLock(async () => {
    if (
      isLoggingOut ||
      useAuthStore.getState().logoutUnconfirmed ||
      useAuthStore.getState().sessionVersion !== versionAtStart
    ) {
      throw {
        isNormalizedAuthError: true,
        status: 401,
        code: 'SESSION_CHANGED',
        field: null,
        message: 'Session changed during renewal.',
      }
    }

    try {
      const response = await refreshClient.post('/auth/refresh', {})
      const data = response?.data

      if (
        !data ||
        data.success !== true ||
        typeof data.accessToken !== 'string' ||
        !data.accessToken.trim()
      ) {
        throw {
          isNormalizedAuthError: true,
          status: 500,
          code: 'UNEXPECTED_RESPONSE',
          field: null,
          message: 'Received an unexpected response while renewing your session.',
        }
      }

      const newAccessToken = data.accessToken.trim()

      if (isLoggingOut || useAuthStore.getState().sessionVersion !== versionAtStart) {
        throw {
          isNormalizedAuthError: true,
          status: 401,
          code: 'SESSION_CHANGED',
          field: null,
          message: 'Session changed during renewal.',
        }
      }

      useAuthStore.getState().setAccessToken(newAccessToken)
      broadcastAuthEvent('SESSION_REFRESHED')
      return newAccessToken
    } catch (error) {
      throw normalizeAuthError(error)
    }
  }).finally(() => {
    sharedRefreshPromise = null
  })

  return sharedRefreshPromise
}

/**
 * Restores an existing browser session on app startup or bfcache restore.
 * Safe under React StrictMode double-mounts (deduplicated via sharedInitPromise).
 */
export const initializeSession = async ({ force = false } = {}) => {
  const state = useAuthStore.getState()

  if (isLoggingOut || state.logoutUnconfirmed) {
    if (state.authStatus !== 'unauthenticated') {
      useAuthStore.getState().clearSession({ logoutUnconfirmed: state.logoutUnconfirmed })
    }
    return useAuthStore.getState()
  }

  if (!force && state.authStatus === 'authenticated' && state.user && state.accessToken) {
    return state
  }

  if (sharedInitPromise) {
    return sharedInitPromise
  }

  useAuthStore.getState().setInitializing()
  const versionAtStart = useAuthStore.getState().sessionVersion

  sharedInitPromise = (async () => {
    try {
      const accessToken = await refreshSessionToken()

      if (isLoggingOut || useAuthStore.getState().sessionVersion !== versionAtStart) {
        return useAuthStore.getState()
      }

      const meResponse = await refreshClient.get('/auth/me', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      })
      const meData = meResponse?.data

      if (!meData || meData.success !== true || !meData.user || typeof meData.user !== 'object') {
        throw {
          isNormalizedAuthError: true,
          status: 500,
          code: 'UNEXPECTED_RESPONSE',
          field: null,
          message: 'Unable to load your account details.',
        }
      }

      if (isLoggingOut || useAuthStore.getState().sessionVersion !== versionAtStart) {
        return useAuthStore.getState()
      }

      useAuthStore.getState().setSession({
        user: meData.user,
        accessToken,
      })

      return useAuthStore.getState()
    } catch (rawError) {
      const error = normalizeAuthError(rawError)

      if (isLoggingOut || useAuthStore.getState().sessionVersion !== versionAtStart) {
        return useAuthStore.getState()
      }

      if (isTransientConnectivityError(error)) {
        useAuthStore.getState().setUnavailable(error.message)
      } else if (isDefinitiveSessionEndError(error)) {
        invalidateSession({ notify: false })
      } else {
        // Do not treat unrelated permission/origin 403 errors as an expired session
        useAuthStore.getState().setUnavailable(error.message)
      }
      return useAuthStore.getState()
    } finally {
      sharedInitPromise = null
    }
  })()

  return sharedInitPromise
}

/**
 * Performs coordinated single-session logout:
 * 1) Blocks new refresh attempts & bumps sessionVersion immediately.
 * 2) Aborts pending authenticated requests & clears user-scoped query cache.
 * 3) Calls POST /api/auth/logout so backend revokes DB session & clears HttpOnly cookie.
 * 4) Clears local state, notifies other tabs, and reports honest status if server fails.
 */
export const performLogout = async () => {
  if (isLoggingOut) return { ok: false, skipped: true }
  isLoggingOut = true

  resetSessionAbortController()
  clearUserScopedCache()
  // Bump sessionVersion immediately so any in-flight refresh response is ignored
  useAuthStore.getState().clearSession({ expired: false, logoutUnconfirmed: false })

  try {
    await refreshClient.post('/auth/logout', {})
    useAuthStore.getState().setLogoutUnconfirmed(false)
    broadcastAuthEvent('LOGOUT')
    return { ok: true, serverConfirmed: true }
  } catch (error) {
    const normalized = normalizeAuthError(error)
    // Never leave private UI accessible; honestly flag unconfirmed server revocation
    useAuthStore.getState().setLogoutUnconfirmed(true)
    broadcastAuthEvent('LOGOUT')
    return {
      ok: false,
      serverConfirmed: false,
      error: normalized,
    }
  } finally {
    isLoggingOut = false
  }
}

/**
 * Retries server-side logout when a previous logout could not be confirmed.
 */
export const retryServerLogout = async () => {
  try {
    await refreshClient.post('/auth/logout', {})
    useAuthStore.getState().setLogoutUnconfirmed(false)
    broadcastAuthEvent('LOGOUT')
    return { ok: true }
  } catch (error) {
    return { ok: false, error: normalizeAuthError(error) }
  }
}

/**
 * Revokes all sessions across all devices via POST /api/auth/logout-all.
 * Captures the current Bearer accessToken before clearing local state so the
 * backend middleware can authorize the revocation cleanly.
 */
export const performLogoutAllDevices = async () => {
  if (isLoggingOut) return { ok: false, skipped: true }
  isLoggingOut = true

  const currentAccessToken = useAuthStore.getState().accessToken

  try {
    if (!currentAccessToken) {
      throw {
        isNormalizedAuthError: true,
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
        field: null,
        message: 'Authentication required to sign out all devices.',
      }
    }

    await refreshClient.post(
      '/auth/logout-all',
      {},
      {
        headers: {
          Authorization: `Bearer ${currentAccessToken}`,
        },
      }
    )

    resetSessionAbortController()
    clearUserScopedCache()
    useAuthStore.getState().clearSession({ expired: false, logoutUnconfirmed: false })
    broadcastAuthEvent('SESSION_REVOKED')
    return { ok: true, serverConfirmed: true }
  } catch (error) {
    const normalized = normalizeAuthError(error)
    return {
      ok: false,
      serverConfirmed: false,
      error: normalized,
    }
  } finally {
    isLoggingOut = false
  }
}

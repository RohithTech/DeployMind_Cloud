import axios from 'axios'
import {
  API_BASE_URL,
  getSessionAbortSignal,
  invalidateSession,
  refreshSessionToken,
} from '@/services/session.service'
import { useAuthStore } from '@/store/authStore'

const DEFAULT_TIMEOUT_MS = 15000

const NON_REFRESHABLE_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/logout-all',
  '/auth/forgot-password',
  '/auth/verify-otp',
  '/auth/resend-otp',
  '/auth/reset-password',
]

const getTrustedApiOrigin = () => {
  try {
    return new URL(API_BASE_URL, window.location.origin).origin
  } catch {
    return null
  }
}

const isTrustedBackendRequest = (config) => {
  const url = config?.url || ''
  if (!/^https?:\/\//i.test(url) && !url.startsWith('//')) {
    return true
  }
  const trustedOrigin = getTrustedApiOrigin()
  if (!trustedOrigin) return false
  try {
    return new URL(url, API_BASE_URL).origin === trustedOrigin
  } catch {
    return false
  }
}

const isExcludedFromRefresh = (url = '') => {
  const lower = String(url).toLowerCase()
  return NON_REFRESHABLE_PATHS.some((path) => lower.includes(path))
}

const setAuthorizationHeader = (config, token) => {
  if (!config.headers) {
    config.headers = {}
  }
  if (typeof config.headers.set === 'function') {
    config.headers.set('Authorization', `Bearer ${token}`)
  } else {
    config.headers.Authorization = `Bearer ${token}`
  }
}

const getSentAuthorizationHeader = (config) => {
  if (!config?.headers) return ''
  if (typeof config.headers.get === 'function') {
    return config.headers.get('Authorization') || ''
  }
  return config.headers.Authorization || config.headers.authorization || ''
}

/**
 * Shared Axios instance for DeployMind backend requests.
 *
 * Security invariants:
 * - Attaches Authorization: Bearer <token> from memory ONLY for trusted backend origin.
 * - Automatically renews expired access tokens strictly on 401 + code === 'TOKEN_EXPIRED'.
 * - Single shared refresh promise prevents concurrent refresh stampedes.
 * - Explicit _authRetry marker prevents infinite retry loops.
 * - Preserves custom timeouts, FormData multipart boundaries, and caller abort signals.
 */
export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: DEFAULT_TIMEOUT_MS,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const isTrusted = isTrustedBackendRequest(config)

  if (!isTrusted) {
    config.withCredentials = false
    return config
  }

  const accessToken = useAuthStore.getState().accessToken
  if (accessToken && !getSentAuthorizationHeader(config)) {
    setAuthorizationHeader(config, accessToken)
  }

  if (!config.signal && !isExcludedFromRefresh(config.url)) {
    config.signal = getSessionAbortSignal()
  }

  return config
})

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config
    const response = error?.response

    if (!originalRequest || !response) {
      return Promise.reject(error)
    }

    const status = response.status
    const errorCode = response.data?.code
    const isExpiredAccessToken = status === 401 && errorCode === 'TOKEN_EXPIRED'

    const isEligible =
      isExpiredAccessToken &&
      isTrustedBackendRequest(originalRequest) &&
      !originalRequest._authRetry &&
      !originalRequest.skipAuthRefresh &&
      !isExcludedFromRefresh(originalRequest.url)

    if (!isEligible) {
      // Explicit terminal session invalidation from protected endpoints
      if (
        isTrustedBackendRequest(originalRequest) &&
        !isExcludedFromRefresh(originalRequest.url) &&
        (errorCode === 'TOKEN_REVOKED' || errorCode === 'SESSION_REVOKED')
      ) {
        invalidateSession({
          notify: true,
          message: 'Your session has ended. Please sign in again.',
        })
      }
      return Promise.reject(error)
    }

    originalRequest._authRetry = true

    try {
      // If another request already renewed the token after this request was sent, reuse it directly
      const sentHeader = getSentAuthorizationHeader(originalRequest)
      const currentToken = useAuthStore.getState().accessToken
      const tokenAlreadyRenewed =
        Boolean(currentToken) && sentHeader !== `Bearer ${currentToken}`

      const nextToken = tokenAlreadyRenewed
        ? currentToken
        : await refreshSessionToken()

      setAuthorizationHeader(originalRequest, nextToken)
      return api.request(originalRequest)
    } catch (refreshError) {
      const statusFromRefresh = refreshError?.status
      // Only wipe session on definite 401/inactive rejection — preserve session on transient or permission errors
      if (statusFromRefresh === 401 || refreshError?.code === 'ACCOUNT_INACTIVE') {
        invalidateSession({
          notify: true,
          message:
            refreshError?.message || 'Your session has expired. Please sign in again.',
        })
      }
      return Promise.reject(refreshError)
    }
  }
)

export default api

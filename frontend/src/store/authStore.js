import { create } from 'zustand'

const sanitizePublicUser = (rawUser) => {
  if (!rawUser || typeof rawUser !== 'object') return null
  const id = rawUser.id ?? rawUser._id
  if (!id || typeof rawUser.email !== 'string') return null

  return {
    id: String(id),
    name: typeof rawUser.name === 'string' ? rawUser.name.trim() : '',
    email: rawUser.email.trim().toLowerCase(),
    role: typeof rawUser.role === 'string' ? rawUser.role : 'client',
    ...(typeof rawUser.status === 'string' &&
    ['active', 'suspended', 'deleted'].includes(rawUser.status)
      ? { status: rawUser.status }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(rawUser, 'createdAt') &&
    (typeof rawUser.createdAt === 'string' || rawUser.createdAt === null)
      ? { createdAt: rawUser.createdAt }
      : {}),
    ...(typeof rawUser.avatarUrl === 'string' && rawUser.avatarUrl.trim()
      ? { avatarUrl: rawUser.avatarUrl.trim() }
      : {}),
    ...(typeof rawUser.isEmailVerified === 'boolean'
      ? { isEmailVerified: rawUser.isEmailVerified }
      : {}),
    ...(Array.isArray(rawUser.authProviders)
      ? {
          authProviders: rawUser.authProviders.filter(
            (provider) => provider === 'local' || provider === 'google'
          ),
        }
      : {}),
    ...(typeof rawUser.hasPassword === 'boolean'
      ? { hasPassword: rawUser.hasPassword }
      : {}),
    ...(typeof rawUser.googleConnected === 'boolean'
      ? { googleConnected: rawUser.googleConnected }
      : {}),
    ...(typeof rawUser.canChangePassword === 'boolean'
      ? { canChangePassword: rawUser.canChangePassword }
      : {}),
    ...(typeof rawUser.canCreatePassword === 'boolean'
      ? { canCreatePassword: rawUser.canCreatePassword }
      : {}),
    ...(typeof rawUser.canConnectGoogle === 'boolean'
      ? { canConnectGoogle: rawUser.canConnectGoogle }
      : {}),
    ...(typeof rawUser.canDisconnectGoogle === 'boolean'
      ? { canDisconnectGoogle: rawUser.canDisconnectGoogle }
      : {}),
  }
}

/**
 * Centralized in-memory authentication state.
 *
 * authStatus values:
 * - 'initializing'    : checking/restoring session via HttpOnly refresh cookie
 * - 'authenticated'   : valid in-memory access token and verified user present
 * - 'unauthenticated' : confirmed no active session
 * - 'unavailable'     : backend unreachable / timed out / 5xx while checking session
 *
 * Security invariants:
 * - No persist middleware (tokens NEVER touch localStorage, sessionStorage, or IndexedDB).
 * - No Redux DevTools middleware (prevents exposing access tokens).
 * - sessionVersion guards against stale async refresh responses overwriting newer state.
 * - logoutUnconfirmed tracks failed server logout so auto-restore will NOT undo user logout.
 */
export const useAuthStore = create((set) => ({
  user: null,
  accessToken: null,
  authStatus: 'initializing',
  sessionError: null,
  sessionVersion: 0,
  hadAuthenticatedSession: false,
  logoutUnconfirmed: false,

  setInitializing: () => {
    set({
      authStatus: 'initializing',
      sessionError: null,
    })
  },

  setSession: ({ user, accessToken }) => {
    const safeUser = sanitizePublicUser(user)
    if (!safeUser || typeof accessToken !== 'string' || !accessToken.trim()) {
      return
    }
    set((state) => ({
      user: safeUser,
      accessToken: accessToken.trim(),
      authStatus: 'authenticated',
      sessionError: null,
      sessionVersion: state.sessionVersion + 1,
      hadAuthenticatedSession: true,
      logoutUnconfirmed: false,
    }))
  },

  setAccessToken: (accessToken) => {
    if (typeof accessToken !== 'string' || !accessToken.trim()) return
    set({ accessToken: accessToken.trim() })
  },

  setUser: (user) => {
    const safeUser = sanitizePublicUser(user)
    if (!safeUser) return
    set({ user: safeUser })
  },

  setUnavailable: (message) => {
    set((state) => ({
      authStatus: 'unavailable',
      sessionError:
        message || 'Unable to verify your session. Please check your connection and retry.',
      user: state.authStatus === 'authenticated' ? state.user : null,
      accessToken: state.authStatus === 'authenticated' ? state.accessToken : null,
    }))
  },

  setLogoutUnconfirmed: (value) => {
    set({ logoutUnconfirmed: Boolean(value) })
  },

  clearSession: ({ expired = false, logoutUnconfirmed = false } = {}) => {
    set((state) => ({
      user: null,
      accessToken: null,
      authStatus: 'unauthenticated',
      sessionError: null,
      sessionVersion: state.sessionVersion + 1,
      hadAuthenticatedSession: expired ? state.hadAuthenticatedSession : false,
      logoutUnconfirmed,
    }))
  },
}))

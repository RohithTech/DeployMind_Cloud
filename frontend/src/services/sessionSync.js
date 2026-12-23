const AUTH_CHANNEL_NAME = 'deploymind-auth-events'
const REFRESH_LOCK_NAME = 'deploymind-auth-refresh'

let channel = null

const getChannel = () => {
  if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') {
    return null
  }
  if (!channel) {
    channel = new window.BroadcastChannel(AUTH_CHANNEL_NAME)
  }
  return channel
}

/**
 * Broadcasts strictly NON-SENSITIVE session lifecycle events across same-origin tabs.
 * NEVER sends access tokens, refresh tokens, passwords, emails, OTPs, or user objects.
 */
export const broadcastAuthEvent = (type) => {
  if (type !== 'LOGOUT' && type !== 'SESSION_REVOKED' && type !== 'SESSION_REFRESHED') {
    return
  }
  try {
    getChannel()?.postMessage({
      type,
      at: Date.now(),
    })
  } catch {
    // Ignore BroadcastChannel errors in restricted browser contexts
  }
}

export const subscribeToAuthEvents = (handler) => {
  const ch = getChannel()
  if (!ch || typeof handler !== 'function') {
    return () => {}
  }

  const onMessage = (event) => {
    const data = event?.data
    if (!data || typeof data.type !== 'string') return
    if (
      data.type === 'LOGOUT' ||
      data.type === 'SESSION_REVOKED' ||
      data.type === 'SESSION_REFRESHED'
    ) {
      handler(data)
    }
  }

  ch.addEventListener('message', onMessage)
  return () => {
    ch.removeEventListener('message', onMessage)
  }
}

/**
 * Serializes refresh token rotation across same-origin tabs via Web Locks API
 * when supported, preventing single-use cookie replay races (REFRESH_TOKEN_REUSED).
 * Gracefully falls back to direct execution in browsers without navigator.locks.
 */
export const runWithRefreshLock = async (fn) => {
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(REFRESH_LOCK_NAME, { mode: 'exclusive' }, fn)
  }
  return fn()
}

import { create } from 'zustand'

const MAX_NOTIFICATIONS = 50
const VALID_SEVERITIES = new Set(['info', 'success', 'warning', 'error'])

const isSafeInternalRoute = (target) => {
  if (typeof target !== 'string') return false
  const trimmed = target.trim()
  return trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('://')
}

/**
 * Session-only, IN-MEMORY Zustand notification store.
 *
 * Security & lifecycle invariants:
 * - No persist middleware (NEVER stored in localStorage, sessionStorage, or IndexedDB).
 * - Strictly scoped to activeUserId; switching users or logging out clears state immediately.
 * - seenDedupeKeys tracks delivered event identities for the active session so polling,
 *   StrictMode double-effects, refetches, and dismissed items do NOT re-appear.
 * - Designed to be replaced cleanly by a MongoDB-backed notification API later.
 */
export const useNotificationStore = create((set, get) => ({
  activeUserId: null,
  notifications: [],
  seenDedupeKeys: new Set(),

  syncUser: (userId) => {
    const normalized = userId ? String(userId) : null
    const current = get().activeUserId
    if (current !== normalized) {
      set({
        activeUserId: normalized,
        notifications: [],
        seenDedupeKeys: new Set(),
      })
    }
  },

  addNotification: (payload) => {
    if (!payload || typeof payload !== 'object') return false
    const state = get()
    const userId = payload.userId ? String(payload.userId) : state.activeUserId
    if (!userId) return false

    // Prevent cross-user leakage
    if (state.activeUserId && userId !== state.activeUserId) {
      return false
    }

    const dedupeKey =
      typeof payload.dedupeKey === 'string' && payload.dedupeKey.trim()
        ? payload.dedupeKey.trim()
        : null

    if (dedupeKey && state.seenDedupeKeys.has(dedupeKey)) {
      return false
    }

    const severity = VALID_SEVERITIES.has(payload.severity)
      ? payload.severity
      : 'info'

    const target = isSafeInternalRoute(payload.target)
      ? payload.target.trim()
      : null

    const item = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId,
      type: typeof payload.type === 'string' ? payload.type : 'general',
      title: typeof payload.title === 'string' ? payload.title.slice(0, 120) : 'Update',
      message: typeof payload.message === 'string' ? payload.message.slice(0, 240) : '',
      severity,
      createdAt: payload.createdAt || new Date().toISOString(),
      readAt: null,
      projectId: payload.projectId ? String(payload.projectId) : null,
      deploymentId: payload.deploymentId ? String(payload.deploymentId) : null,
      versionNumber:
        Number.isInteger(payload.versionNumber) && payload.versionNumber > 0
          ? payload.versionNumber
          : null,
      target,
      dedupeKey,
    }

    const nextSeen = new Set(state.seenDedupeKeys)
    if (dedupeKey) {
      nextSeen.add(dedupeKey)
    }

    set({
      activeUserId: userId,
      notifications: [item, ...state.notifications].slice(0, MAX_NOTIFICATIONS),
      seenDedupeKeys: nextSeen,
    })

    return true
  },

  markAsRead: (id) => {
    if (!id) return
    const now = new Date().toISOString()
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.id === id && !n.readAt ? { ...n, readAt: now } : n
      ),
    }))
  },

  markAllAsRead: () => {
    const now = new Date().toISOString()
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.readAt ? n : { ...n, readAt: now }
      ),
    }))
  },

  removeNotification: (id) => {
    if (!id) return
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    }))
  },

  clearNotifications: () => {
    set({
      notifications: [],
    })
  },

  neutralizeProjectLinks: (projectId) => {
    if (!projectId) return
    const targetId = String(projectId)
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.projectId === targetId && n.type !== 'project_deleted'
          ? { ...n, target: null }
          : n
      ),
    }))
  },

  resetStore: () => {
    set({
      activeUserId: null,
      notifications: [],
      seenDedupeKeys: new Set(),
    })
  },

  getUnreadCount: () =>
    get().notifications.reduce((acc, item) => (item.readAt ? acc : acc + 1), 0),
}))

import { useMemo } from 'react'
import { useAuthStore } from '@/store/authStore'
import { useNotificationStore } from '@/store/notificationStore'

export const useNotifications = () => {
  const userId = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null))
  const notifications = useNotificationStore((s) => s.notifications)
  const addNotification = useNotificationStore((s) => s.addNotification)
  const markAsRead = useNotificationStore((s) => s.markAsRead)
  const markAllAsRead = useNotificationStore((s) => s.markAllAsRead)
  const removeNotification = useNotificationStore((s) => s.removeNotification)
  const clearNotifications = useNotificationStore((s) => s.clearNotifications)

  const userNotifications = useMemo(
    () =>
      userId
        ? notifications.filter((item) => item.userId === userId)
        : [],
    [notifications, userId]
  )

  const unreadCount = useMemo(
    () => userNotifications.reduce((acc, item) => (item.readAt ? acc : acc + 1), 0),
    [userNotifications]
  )

  return {
    notifications: userNotifications,
    unreadCount,
    addNotification,
    markAsRead,
    markAllAsRead,
    removeNotification,
    clearNotifications,
  }
}

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCheck, Trash2 } from 'lucide-react'
import { NotificationEmptyState } from '@/components/notifications/NotificationEmptyState'
import { NotificationItem } from '@/components/notifications/NotificationItem'
import { Button } from '@/components/ui/button'
import { useNotifications } from '@/hooks/useNotifications'
import { cn } from '@/lib/utils'

export const NotificationPanel = ({ onClose }) => {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('all')
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    removeNotification,
    clearNotifications,
  } = useNotifications()

  const visibleItems = useMemo(
    () =>
      filter === 'unread'
        ? notifications.filter((item) => !item.readAt)
        : notifications,
    [notifications, filter]
  )

  const handleSelectItem = (item) => {
    markAsRead(item.id)
    if (item.target) {
      navigate(item.target)
    }
    onClose?.()
  }

  return (
    <div className="flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Notifications
          </h2>
          {unreadCount > 0 ? (
            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-primary tabular-nums">
              {unreadCount}
            </span>
          ) : null}
        </div>

        {unreadCount > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={markAllAsRead}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            <span>Mark all as read</span>
          </Button>
        ) : null}
      </div>

      {/* Filter Tabs */}
      <div
        role="tablist"
        aria-label="Notification filters"
        className="flex items-center gap-1 border-b border-border px-3.5 py-2"
      >
        {[
          { id: 'all', label: 'All' },
          { id: 'unread', label: 'Unread' },
        ].map((tab) => {
          const isActive = filter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setFilter(tab.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive
                  ? 'bg-accent text-primary'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              )}
            >
              {tab.label}
              {tab.id === 'unread' && unreadCount > 0
                ? ` (${unreadCount})`
                : ''}
            </button>
          )
        })}
      </div>

      {/* Notification List */}
      <div className="max-h-[360px] overflow-y-auto">
        {visibleItems.length === 0 ? (
          <NotificationEmptyState filter={filter} />
        ) : (
          <ul className="divide-y divide-border">
            {visibleItems.map((item) => (
              <NotificationItem
                key={item.id}
                item={item}
                onSelect={handleSelectItem}
                onDismiss={removeNotification}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Footer */}
      {notifications.length > 0 ? (
        <div className="flex items-center justify-between border-t border-border px-3.5 py-2">
          <span className="text-[11px] text-muted-foreground">
            Session updates only
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={clearNotifications}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-3" aria-hidden="true" />
            <span>Clear all</span>
          </Button>
        </div>
      ) : null}
    </div>
  )
}

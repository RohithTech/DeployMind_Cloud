import { formatDistanceToNow } from 'date-fns'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const SEVERITY_META = {
  success: {
    icon: CheckCircle2,
    className: 'text-emerald-600 dark:text-emerald-400',
  },
  warning: {
    icon: AlertTriangle,
    className: 'text-amber-600 dark:text-amber-400',
  },
  error: {
    icon: AlertCircle,
    className: 'text-destructive',
  },
  info: {
    icon: Info,
    className: 'text-primary',
  },
}

const formatRelative = (value) => {
  try {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return 'Just now'
    return formatDistanceToNow(date, { addSuffix: true })
  } catch {
    return 'Just now'
  }
}

export const NotificationItem = ({ item, onSelect, onDismiss }) => {
  const isUnread = !item.readAt
  const meta = SEVERITY_META[item.severity] || SEVERITY_META.info
  const Icon = meta.icon

  return (
    <li
      className={cn(
        'group relative flex items-start gap-2.5 px-3.5 py-3 transition-colors',
        isUnread
          ? 'bg-accent/45 hover:bg-accent/65'
          : 'hover:bg-secondary/50'
      )}
    >
      <Icon
        className={cn('mt-0.5 size-4 shrink-0', meta.className)}
        aria-hidden="true"
      />

      <button
        type="button"
        onClick={() => onSelect?.(item)}
        className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <p className="truncate text-xs font-semibold text-foreground">
            {item.title}
          </p>
          {isUnread ? (
            <span
              aria-label="Unread"
              className="size-1.5 shrink-0 rounded-full bg-primary"
            />
          ) : null}
        </div>
        {item.message ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.message}
          </p>
        ) : null}
        <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
          {formatRelative(item.createdAt)}
        </p>
      </button>

      <button
        type="button"
        aria-label={`Dismiss notification: ${item.title}`}
        onClick={(event) => {
          event.stopPropagation()
          onDismiss?.(item.id)
        }}
        className="absolute top-2.5 right-2.5 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-secondary hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </li>
  )
}

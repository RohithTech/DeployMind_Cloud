import { formatDistanceToNow, isValid, parseISO } from 'date-fns'
import {
  Activity,
  AlertCircle,
  CircleCheck,
  CircleX,
  FolderPlus,
  History,
  PencilLine,
  RefreshCw,
  Rocket,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const ACTIVITY_META = {
  project_created: {
    icon: FolderPlus,
    iconClassName: 'bg-accent text-primary',
    dotClassName: 'bg-primary',
  },
  project_updated: {
    icon: PencilLine,
    iconClassName: 'bg-secondary text-foreground',
    dotClassName: 'bg-slate-400',
  },
  deployment_started: {
    icon: Rocket,
    iconClassName: 'bg-amber-50 text-warning',
    dotClassName: 'bg-warning',
  },
  deployment_succeeded: {
    icon: CircleCheck,
    iconClassName: 'bg-emerald-50 text-success',
    dotClassName: 'bg-success',
  },
  deployment_failed: {
    icon: CircleX,
    iconClassName: 'bg-red-50 text-destructive',
    dotClassName: 'bg-destructive',
  },
}

const DEFAULT_ACTIVITY_META = {
  icon: Activity,
  iconClassName: 'bg-secondary text-muted-foreground',
  dotClassName: 'bg-slate-400',
}

const parseDateValue = (value) => {
  if (!value) return null
  const date = typeof value === 'string' ? parseISO(value) : new Date(value)
  return isValid(date) ? date : null
}

const formatRelativeTime = (value) => {
  const date = parseDateValue(value)
  if (!date) return '—'
  return formatDistanceToNow(date, { addSuffix: true })
}

export const RecentActivity = ({
  title = 'Recent activity',
  subtitle = 'Latest project updates and deployment events.',
  emptyTitle,
  emptyDescription = 'Project creations, updates, and deployment events will appear here once activity tracking is connected.',
  errorTitle = 'Could not load recent activity',
  activities = [],
  loading = false,
  error = null,
  isUnavailable = false,
  onRetry,
}) => {
  const safeActivities = Array.isArray(activities) ? activities : []
  const resolvedEmptyTitle =
    emptyTitle ??
    (isUnavailable ? 'Activity history is not available yet' : 'No recent activity')

  return (
    <section
      aria-labelledby="recent-activity-heading"
      className="flex h-full min-w-0 flex-col rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            id="recent-activity-heading"
            className="text-base font-semibold text-foreground"
          >
            {title}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <div className="mt-4 flex flex-1 flex-col">
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="space-y-3"
          >
            <span className="sr-only">Loading {title.toLowerCase()}</span>
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="flex items-center gap-3 rounded-lg border border-border/60 p-3"
              >
                <div className="size-8 shrink-0 animate-pulse rounded-lg bg-secondary" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-3.5 w-3/5 animate-pulse rounded bg-secondary" />
                  <div className="h-3 w-2/5 animate-pulse rounded bg-secondary" />
                </div>
                <div className="h-3 w-16 shrink-0 animate-pulse rounded bg-secondary" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-1 flex-col items-center justify-center rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-8 text-center"
          >
            <AlertCircle
              className="size-6 text-destructive"
              aria-hidden="true"
            />
            <p className="mt-2.5 text-sm font-medium text-foreground">
              {errorTitle}
            </p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              {typeof error === 'string'
                ? error
                : 'Please try refreshing again shortly.'}
            </p>
            {onRetry ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="mt-4 gap-1.5"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            ) : null}
          </div>
        ) : safeActivities.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 px-4 py-8 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
              <History className="size-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-medium text-foreground">
              {resolvedEmptyTitle}
            </p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
              {emptyDescription}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {safeActivities.map((item, index) => {
              const meta = ACTIVITY_META[item.type] ?? DEFAULT_ACTIVITY_META
              const Icon = meta.icon
              const key = item.id ?? `${item.type ?? 'activity'}-${index}`
              const parsedDate = parseDateValue(item.timestamp)

              return (
                <li
                  key={key}
                  className="flex items-start gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div
                    aria-hidden="true"
                    className={cn(
                      'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
                      meta.iconClassName
                    )}
                  >
                    <Icon className="size-4" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          meta.dotClassName
                        )}
                      />
                      <p className="break-words text-sm font-medium text-foreground">
                        {item.projectName || 'Untitled project'}
                      </p>
                    </div>
                    <p className="mt-0.5 break-words text-xs text-muted-foreground">
                      {item.description || 'Activity recorded'}
                    </p>
                  </div>

                  <time
                    dateTime={parsedDate ? parsedDate.toISOString() : undefined}
                    className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums"
                  >
                    {formatRelativeTime(item.timestamp)}
                  </time>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

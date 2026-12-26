import { AlertTriangle, CheckCircle2, Layers, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

const STAT_ITEMS = [
  {
    key: 'total',
    label: 'Total Deployments',
    icon: Layers,
    accent: 'text-primary bg-accent',
  },
  {
    key: 'live',
    label: 'Live',
    icon: CheckCircle2,
    accent:
      'text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-950/50',
  },
  {
    key: 'failed',
    label: 'Failed',
    icon: XCircle,
    accent: 'text-destructive bg-red-50 dark:bg-red-950/50',
  },
  {
    key: 'recoveryRequired',
    label: 'Needs Reconciliation',
    icon: AlertTriangle,
    accent:
      'text-amber-600 bg-amber-50 dark:text-amber-400 dark:bg-amber-950/50',
  },
]

export const DeploymentOverviewCards = ({
  stats = null,
  isLoading = false,
  isError = false,
}) => {
  return (
    <section
      aria-label="Deployment overview statistics"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4"
    >
      {STAT_ITEMS.map((item) => {
        const Icon = item.icon
        const value =
          !isError && stats && typeof stats[item.key] === 'number'
            ? stats[item.key]
            : null

        return (
          <div
            key={item.key}
            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-muted-foreground">
                {item.label}
              </p>
              {isLoading ? (
                <div className="mt-2 h-7 w-12 animate-pulse rounded bg-secondary" />
              ) : (
                <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                  {value !== null ? value.toLocaleString() : '—'}
                </p>
              )}
            </div>
            <div
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg',
                item.accent
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
            </div>
          </div>
        )
      })}
    </section>
  )
}

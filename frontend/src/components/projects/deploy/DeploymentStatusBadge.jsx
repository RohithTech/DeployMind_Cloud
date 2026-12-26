import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { normalizeDeploymentStatus } from '@/services/deployment.service'

const CATEGORY_CLASSES = {
  queued: {
    badge:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-300',
    dot: 'bg-sky-500 animate-pulse',
  },
  preparing: {
    badge:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
    dot: 'bg-primary animate-pulse',
  },
  building: {
    badge:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300',
    dot: 'bg-warning animate-pulse',
  },
  deploying: {
    badge:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
    dot: 'bg-primary animate-pulse',
  },
  succeeded: {
    badge:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300',
    dot: 'bg-success',
  },
  recovery: {
    badge:
      'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300',
    dot: 'bg-amber-500',
  },
  failed: {
    badge:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300',
    dot: 'bg-destructive',
  },
  cancelled: {
    badge:
      'border-border bg-secondary text-muted-foreground',
    dot: 'bg-muted-foreground',
  },
  unknown: {
    badge:
      'border-border bg-secondary text-muted-foreground',
    dot: 'bg-muted-foreground',
  },
}

export const DeploymentStatusBadge = ({ status, className }) => {
  const normalized = normalizeDeploymentStatus(status)
  const style = CATEGORY_CLASSES[normalized.category] ?? CATEGORY_CLASSES.unknown

  return (
    <Badge
      variant="outline"
      className={cn(
        'h-6 gap-1.5 rounded-full px-2.5 text-xs font-medium',
        style.badge,
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', style.dot)}
      />
      <span>{normalized.label}</span>
    </Badge>
  )
}

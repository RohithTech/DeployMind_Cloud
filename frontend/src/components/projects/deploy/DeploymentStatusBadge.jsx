import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { normalizeDeploymentStatus } from '@/services/deployment.service'

const CATEGORY_CLASSES = {
  submitted: {
    badge: 'border-violet-200 bg-accent text-primary',
    dot: 'bg-primary',
  },
  queued: {
    badge: 'border-sky-200 bg-sky-50 text-sky-700',
    dot: 'bg-sky-500',
  },
  building: {
    badge: 'border-amber-200 bg-amber-50 text-amber-700',
    dot: 'bg-warning animate-pulse',
  },
  deploying: {
    badge: 'border-violet-200 bg-accent text-primary',
    dot: 'bg-primary animate-pulse',
  },
  succeeded: {
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dot: 'bg-success',
  },
  failed: {
    badge: 'border-red-200 bg-red-50 text-red-700',
    dot: 'bg-destructive',
  },
  cancelled: {
    badge: 'border-slate-200 bg-slate-100 text-slate-600',
    dot: 'bg-slate-400',
  },
  unknown: {
    badge: 'border-slate-200 bg-slate-100 text-slate-600',
    dot: 'bg-slate-400',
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

import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const STATUS_CONFIG = {
  live: {
    label: 'Live',
    badgeClassName: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dotClassName: 'bg-success',
  },
  building: {
    label: 'Building',
    badgeClassName: 'border-amber-200 bg-amber-50 text-amber-700',
    dotClassName: 'bg-warning',
  },
  failed: {
    label: 'Failed',
    badgeClassName: 'border-red-200 bg-red-50 text-red-700',
    dotClassName: 'bg-destructive',
  },
  pending: {
    label: 'Pending',
    badgeClassName: 'border-slate-200 bg-slate-100 text-slate-600',
    dotClassName: 'bg-slate-400',
  },
  unknown: {
    label: 'Unavailable',
    badgeClassName: 'border-slate-200 bg-slate-100 text-slate-600',
    dotClassName: 'bg-slate-400',
  },
}

export const ProjectStatusBadge = ({ status = 'unknown', className }) => {
  const normalized =
    typeof status === 'string' ? status.toLowerCase() : 'unknown'
  const config = STATUS_CONFIG[normalized] ?? STATUS_CONFIG.unknown

  return (
    <Badge
      variant="outline"
      className={cn(
        'h-6 gap-1.5 rounded-full px-2.5 text-xs font-medium',
        config.badgeClassName,
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', config.dotClassName)}
      />
      <span>{config.label}</span>
    </Badge>
  )
}

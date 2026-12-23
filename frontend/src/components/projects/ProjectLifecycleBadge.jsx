import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const LIFECYCLE_STATUS_MAP = {
  active: {
    label: 'Active',
    badgeClassName: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    dotClassName: 'bg-emerald-500',
  },
  repo_created: {
    label: 'Repository created',
    badgeClassName: 'border-blue-200 bg-blue-50 text-blue-800',
    dotClassName: 'bg-blue-500',
  },
  upload_failed: {
    label: 'Upload failed',
    badgeClassName: 'border-red-200 bg-red-50 text-red-800',
    dotClassName: 'bg-red-500',
  },
  archived: {
    label: 'Archived',
    badgeClassName: 'border-slate-200 bg-slate-100 text-slate-600',
    dotClassName: 'bg-slate-400',
  },
  unknown: {
    label: 'Unknown',
    badgeClassName: 'border-slate-200 bg-slate-100 text-slate-600',
    dotClassName: 'bg-slate-400',
  },
}

/**
 * Displays MongoDB project lifecycle status (distinct from live deployment status).
 * Never renames "Active" to "Live".
 */
export const ProjectLifecycleBadge = ({ status, className }) => {
  const normalized =
    typeof status === 'string' ? status.trim().toLowerCase() : 'unknown'
  const config = LIFECYCLE_STATUS_MAP[normalized] ?? LIFECYCLE_STATUS_MAP.unknown

  return (
    <Badge
      variant="outline"
      className={cn(
        'h-6 gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap',
        config.badgeClassName,
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 shrink-0 rounded-full', config.dotClassName)}
      />
      <span>{config.label}</span>
    </Badge>
  )
}

import { motion, useReducedMotion } from 'motion/react'
import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

const TREND_TONE_CLASSES = {
  positive: 'text-success',
  negative: 'text-destructive',
  neutral: 'text-muted-foreground',
}

const hasDisplayValue = (value) => {
  if (value === null || value === undefined || value === '') return false
  if (typeof value === 'number' && !Number.isFinite(value)) return false
  return true
}

export const StatsCard = ({
  title,
  value,
  icon: Icon,
  description,
  loading = false,
  error = false,
  trend = null,
  className,
  delay = 0,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const showValue = hasDisplayValue(value)
  const displayValue = showValue ? value : '—'

  return (
    <motion.article
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, delay, ease: [0.22, 1, 0.36, 1] }
      }
      className={cn(
        'group flex min-w-0 flex-col justify-between rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:border-violet-200 hover:shadow-[0_4px_12px_rgba(15,23,42,0.05)]',
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-muted-foreground">
            {title}
          </p>

          <div className="mt-2.5 min-h-[2.25rem] flex items-center">
            {loading ? (
              <div
                aria-label={`Loading ${title}`}
                className="h-8 w-20 animate-pulse rounded-md bg-secondary"
              />
            ) : error ? (
              <span
                className="text-3xl font-semibold leading-none tracking-tight text-muted-foreground tabular-nums"
                aria-label={`${title} unavailable`}
              >
                —
              </span>
            ) : (
              <span
                className={cn(
                  'text-3xl font-semibold leading-none tracking-tight tabular-nums',
                  showValue ? 'text-foreground' : 'text-muted-foreground/70'
                )}
                aria-label={showValue ? undefined : `${title} unavailable`}
              >
                {displayValue}
              </span>
            )}
          </div>
        </div>

        {Icon ? (
          <div
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary transition-colors duration-200 group-hover:bg-violet-100"
          >
            <Icon className="size-5" strokeWidth={1.8} />
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex min-h-[1.25rem] items-center gap-1.5 text-xs">
        {loading ? (
          <div className="h-3.5 w-28 animate-pulse rounded bg-secondary" />
        ) : error ? (
          <span className="inline-flex items-center gap-1 text-destructive">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Unable to load metric</span>
          </span>
        ) : trend?.label ? (
          <span
            className={cn(
              'truncate font-medium',
              TREND_TONE_CLASSES[trend.tone] ?? TREND_TONE_CLASSES.neutral
            )}
          >
            {trend.label}
          </span>
        ) : description ? (
          <span className="truncate text-muted-foreground">{description}</span>
        ) : null}
      </div>
    </motion.article>
  )
}

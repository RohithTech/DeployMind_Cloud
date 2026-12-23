import { format, isValid, parseISO } from 'date-fns'
import { cn } from '@/lib/utils'

const LEVEL_STYLES = {
  info: {
    text: 'text-sky-200',
    badge: 'text-sky-200 bg-sky-500/20 border-sky-400/35',
    dot: 'bg-sky-400',
    label: 'INFO',
  },
  success: {
    text: 'text-emerald-200',
    badge: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/35',
    dot: 'bg-emerald-400',
    label: 'SUCCESS',
  },
  warning: {
    text: 'text-amber-200',
    badge: 'text-amber-200 bg-amber-500/20 border-amber-400/35',
    dot: 'bg-amber-400',
    label: 'WARN',
  },
  error: {
    text: 'text-red-200',
    badge: 'text-red-200 bg-red-500/20 border-red-400/35',
    dot: 'bg-red-400',
    label: 'ERROR',
  },
}

const formatLogTime = (timestamp) => {
  if (!timestamp) return '--:--:--'
  const date = typeof timestamp === 'string' ? parseISO(timestamp) : new Date(timestamp)
  if (!isValid(date)) return '--:--:--'
  return format(date, 'HH:mm:ss')
}

export const LogEntry = ({ entry }) => {
  const style = LEVEL_STYLES[entry?.level] ?? LEVEL_STYLES.info
  const timeText = formatLogTime(entry?.timestamp)

  return (
    <div className="group flex items-start gap-2.5 rounded-md px-2.5 py-1.5 font-mono text-xs leading-relaxed transition-colors hover:bg-white/5 sm:text-[13px]">
      <time
        dateTime={entry?.timestamp || undefined}
        className="shrink-0 select-none text-[11px] text-slate-300/85 tabular-nums sm:text-xs"
      >
        {timeText}
      </time>

      <span
        aria-hidden="true"
        className={cn('mt-2 size-1.5 shrink-0 rounded-full', style.dot)}
      />

      <span
        className={cn(
          'shrink-0 rounded border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide',
          style.badge
        )}
      >
        {entry?.tag || style.label}
      </span>

      <span className={cn('min-w-0 flex-1 whitespace-pre-wrap break-all', style.text)}>
        {entry?.message}
      </span>
    </div>
  )
}

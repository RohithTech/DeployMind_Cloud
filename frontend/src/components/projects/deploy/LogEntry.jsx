import { format, isValid, parseISO } from 'date-fns'
import { cn } from '@/lib/utils'

const LEVEL_STYLES = {
  info: {
    text: 'text-slate-200',
    badge: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
    label: 'INFO',
  },
  success: {
    text: 'text-emerald-200',
    badge: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
    label: 'OK',
  },
  warning: {
    text: 'text-amber-200',
    badge: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
    label: 'WARN',
  },
  error: {
    text: 'text-red-200',
    badge: 'text-red-300 bg-red-500/15 border-red-400/30',
    label: 'ERR',
  },
}

const formatLogTime = (timestamp) => {
  if (!timestamp) return '--:--:--'
  const date =
    typeof timestamp === 'string' ? parseISO(timestamp) : new Date(timestamp)
  if (!isValid(date)) return '--:--:--'
  return format(date, 'HH:mm:ss')
}

export const LogEntry = ({ entry }) => {
  const style = LEVEL_STYLES[entry?.level] ?? LEVEL_STYLES.info
  const timeText = formatLogTime(entry?.timestamp)

  return (
    <div className="flex items-start gap-2.5 rounded px-2.5 py-1 font-mono text-xs leading-5 transition-colors hover:bg-white/[0.04]">
      <time
        dateTime={entry?.timestamp || undefined}
        className="w-[62px] shrink-0 select-none text-[11px] text-slate-400 tabular-nums"
      >
        {timeText}
      </time>

      <span
        className={cn(
          'w-11 shrink-0 rounded border py-px text-center text-[10px] font-semibold uppercase tracking-wider',
          style.badge
        )}
      >
        {style.label}
      </span>

      <span
        className={cn(
          'min-w-0 flex-1 whitespace-pre-wrap break-words',
          style.text
        )}
      >
        {entry?.message}
      </span>
    </div>
  )
}

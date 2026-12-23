import { useState } from 'react'
import {
  ArrowDown,
  Check,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const LEVEL_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'info', label: 'Info' },
  { value: 'success', label: 'Success' },
  { value: 'warning', label: 'Warning' },
  { value: 'error', label: 'Error' },
]

export const LogToolbar = ({
  levelFilter,
  onLevelFilterChange,
  hasLogs,
  autoScroll,
  onResumeAutoScroll,
  expanded,
  onToggleExpanded,
  onCopyLogs,
  onDownloadLogs,
  onClearLogs,
}) => {
  const [copyState, setCopyState] = useState('idle') // 'idle' | 'copied' | 'error'

  const handleCopy = async () => {
    const ok = await onCopyLogs?.()
    setCopyState(ok ? 'copied' : 'error')
    window.setTimeout(() => setCopyState('idle'), 1800)
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-slate-900/95 px-3 py-2.5 sm:px-4">
      {/* Level filter pills */}
      <div
        role="group"
        aria-label="Filter logs by level"
        className="flex flex-wrap items-center gap-1.5"
      >
        {LEVEL_FILTERS.map((filter) => {
          const active = levelFilter === filter.value
          return (
            <button
              key={filter.value}
              type="button"
              onClick={() => onLevelFilterChange(filter.value)}
              aria-pressed={active}
              className={cn(
                'min-h-11 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 sm:min-h-8',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              )}
            >
              {filter.label}
            </button>
          )
        })}
      </div>

      {/* Terminal actions with comfortable mobile touch targets */}
      <div className="flex flex-wrap items-center gap-1.5">
        {!autoScroll && hasLogs ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onResumeAutoScroll}
            className="min-h-11 gap-1.5 px-2.5 text-xs text-violet-200 hover:bg-slate-800 hover:text-white sm:min-h-8"
          >
            <ArrowDown className="size-3.5" aria-hidden="true" />
            <span>Resume scroll</span>
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasLogs}
          onClick={handleCopy}
          aria-label="Copy logs"
          className="min-h-11 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 sm:min-h-8"
        >
          {copyState === 'copied' ? (
            <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          <span>
            {copyState === 'copied'
              ? 'Copied'
              : copyState === 'error'
                ? 'Failed'
                : 'Copy'}
          </span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasLogs}
          onClick={onDownloadLogs}
          aria-label="Download logs"
          className="min-h-11 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 sm:min-h-8"
        >
          <Download className="size-3.5" aria-hidden="true" />
          <span className="hidden min-[400px]:inline">Download</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasLogs}
          onClick={onClearLogs}
          title="Clear visible logs locally (does not delete server records)"
          aria-label="Clear visible logs locally"
          className="min-h-11 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-red-300 disabled:opacity-40 sm:min-h-8"
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          <span className="hidden min-[400px]:inline">Clear</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onToggleExpanded}
          aria-label={expanded ? 'Shrink log window' : 'Expand log window'}
          className="min-h-11 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white sm:min-h-8"
        >
          {expanded ? (
            <Minimize2 className="size-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">
            {expanded ? 'Collapse' : 'Expand'}
          </span>
        </Button>
      </div>
    </div>
  )
}

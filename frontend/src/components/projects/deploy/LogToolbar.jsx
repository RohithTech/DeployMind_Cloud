import { useState } from 'react'
import {
  ArrowDown,
  Check,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const LEVEL_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'info', label: 'Info' },
  { value: 'warning', label: 'Warning' },
  { value: 'error', label: 'Error' },
]

export const LogToolbar = ({
  levelFilter,
  onLevelFilterChange,
  searchQuery = '',
  onSearchQueryChange,
  hasLogs,
  autoScroll,
  onToggleAutoScroll,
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
    <div className="flex flex-col gap-2.5 border-b border-slate-800 bg-slate-900/95 px-3 py-2.5 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Level filter pills */}
        <div
          role="group"
          aria-label="Filter logs by severity"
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
                  'min-h-9 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:min-h-7',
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

        {/* Search input */}
        {typeof onSearchQueryChange === 'function' ? (
          <div className="relative flex w-full items-center sm:w-56">
            <Search
              className="pointer-events-none absolute left-2.5 size-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Search logs..."
              aria-label="Search deployment logs"
              className="h-8 w-full rounded-md border border-slate-700 bg-slate-950/70 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                aria-label="Clear log search"
                className="absolute right-2 rounded p-0.5 text-slate-400 hover:text-white"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Terminal actions */}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {typeof onToggleAutoScroll === 'function' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleAutoScroll}
            aria-pressed={autoScroll}
            className={cn(
              'min-h-8 gap-1.5 px-2.5 text-xs hover:bg-slate-800 hover:text-white',
              autoScroll ? 'text-sky-300' : 'text-slate-400'
            )}
          >
            <ArrowDown className="size-3.5" aria-hidden="true" />
            <span>{autoScroll ? 'Auto-scroll: On' : 'Auto-scroll: Off'}</span>
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasLogs}
          onClick={handleCopy}
          aria-label="Copy logs"
          className="min-h-8 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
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
          className="min-h-8 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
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
          className="min-h-8 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-red-300 disabled:opacity-40"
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
          className="min-h-8 gap-1.5 px-2.5 text-xs text-slate-200 hover:bg-slate-800 hover:text-white"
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

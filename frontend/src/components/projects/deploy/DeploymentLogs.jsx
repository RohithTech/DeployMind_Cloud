import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, Loader2, Terminal } from 'lucide-react'
import { LogEntry } from '@/components/projects/deploy/LogEntry'
import { LogToolbar } from '@/components/projects/deploy/LogToolbar'
import { cn } from '@/lib/utils'
import { sanitizeLogText } from '@/services/deployment.service'

const formatLogsForExport = (logs) =>
  logs
    .map((entry) => {
      const ts = entry.timestamp || '--:--:--'
      const tag = entry.tag || entry.level.toUpperCase()
      return `${ts} [${tag}] ${sanitizeLogText(entry.message)}`
    })
    .join('\n')

export const DeploymentLogs = ({
  logs = [],
  lastSequence = 0,
  logsAvailable = null,
  logsNote = null,
  isFetching = false,
  error = null,
  projectName = 'deployment',
  deployId = null,
  defaultExpanded = false,
}) => {
  const scrollRef = useRef(null)
  const panelId = useId()
  const [panelOpen, setPanelOpen] = useState(defaultExpanded)
  const [levelFilter, setLevelFilter] = useState('all')
  const [autoScroll, setAutoScroll] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [clearedUpToSequence, setClearedUpToSequence] = useState(0)

  const visibleLogs = useMemo(() => {
    return logs.filter((entry) => {
      if (entry.sequence <= clearedUpToSequence) return false
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false
      return true
    })
  }, [logs, clearedUpToSequence, levelFilter])

  // Auto-scroll smoothly to latest entry only while terminal is open & autoScroll is active
  useEffect(() => {
    if (!panelOpen || !autoScroll || !scrollRef.current) return
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [panelOpen, visibleLogs.length, autoScroll])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setAutoScroll(distanceFromBottom <= 32)
  }

  const handleResumeAutoScroll = () => {
    setAutoScroll(true)
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }

  const handleCopyLogs = async () => {
    if (visibleLogs.length === 0 || !navigator?.clipboard?.writeText) {
      return false
    }
    try {
      await navigator.clipboard.writeText(formatLogsForExport(visibleLogs))
      return true
    } catch {
      return false
    }
  }

  const handleDownloadLogs = () => {
    if (visibleLogs.length === 0) return
    const content = formatLogsForExport(visibleLogs)
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const safeName = String(projectName || 'deployment')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
    const suffix = deployId ? `-${String(deployId).slice(0, 8)}` : ''

    const link = document.createElement('a')
    link.href = url
    link.download = `${safeName}${suffix}-logs.txt`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const handleClearVisibleLogs = () => {
    setClearedUpToSequence(lastSequence)
  }

  return (
    <section
      aria-labelledby="deployment-logs-heading"
      className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
    >
      {/* Always-visible collapsible header — collapsing never interrupts parent polling */}
      <button
        type="button"
        onClick={() => setPanelOpen((prev) => !prev)}
        aria-expanded={panelOpen}
        aria-controls={panelId}
        className="flex w-full flex-wrap items-center justify-between gap-2 bg-slate-950/75 px-4 py-3.5 text-left transition-colors hover:bg-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Terminal
            className="size-4 shrink-0 text-violet-400"
            aria-hidden="true"
          />
          <span
            id="deployment-logs-heading"
            className="text-sm font-semibold text-slate-100"
          >
            View Technical Details (Logs)
          </span>
          {deployId ? (
            <span className="hidden truncate font-mono text-xs text-slate-300/75 sm:inline">
              {deployId}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5 text-xs text-slate-300">
          {isFetching ? (
            <span className="inline-flex items-center gap-1.5 text-violet-300">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              <span>Syncing</span>
            </span>
          ) : null}
          <span className="tabular-nums">
            {visibleLogs.length} {visibleLogs.length === 1 ? 'line' : 'lines'}
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-slate-300 transition-transform duration-150',
              panelOpen && 'rotate-180'
            )}
            aria-hidden="true"
          />
        </div>
      </button>

      {panelOpen ? (
        <div id={panelId} className="border-t border-slate-800">
          <LogToolbar
            levelFilter={levelFilter}
            onLevelFilterChange={setLevelFilter}
            hasLogs={visibleLogs.length > 0}
            autoScroll={autoScroll}
            onResumeAutoScroll={handleResumeAutoScroll}
            expanded={expanded}
            onToggleExpanded={() => setExpanded((prev) => !prev)}
            onCopyLogs={handleCopyLogs}
            onDownloadLogs={handleDownloadLogs}
            onClearLogs={handleClearVisibleLogs}
          />

          {/* Non-blocking log fetch error notice */}
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100"
            >
              <AlertTriangle
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>
                Logs temporarily unavailable:{' '}
                {error.message || 'Unable to fetch logs.'} Progress monitoring
                continues separately.
              </span>
            </div>
          ) : null}

          {/* Provider log availability note */}
          {logsAvailable === false && logsNote ? (
            <div className="border-b border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-200">
              {logsNote}
            </div>
          ) : null}

          {/* Scrollable terminal viewport (no aria-live to avoid noisy log-by-log announcements) */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className={cn(
              'overflow-x-auto overflow-y-auto px-2 py-3 transition-[max-height] duration-150 sm:px-3',
              expanded
                ? 'max-h-[600px] min-h-[260px]'
                : 'max-h-[320px] min-h-[160px]'
            )}
          >
            {visibleLogs.length === 0 ? (
              <div className="flex h-32 flex-col items-center justify-center px-4 text-center font-mono text-xs text-slate-300/80">
                <p>
                  {clearedUpToSequence > 0 && logs.length > 0
                    ? 'Visible logs cleared locally. New log entries will appear here.'
                    : levelFilter !== 'all' && logs.length > 0
                      ? `No ${levelFilter} log entries recorded.`
                      : logsAvailable === false
                        ? 'No provider build logs are available for this deployment.'
                        : 'Waiting for deployment logs from the server...'}
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleLogs.map((entry) => (
                  <LogEntry key={entry.id} entry={entry} />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  )
}

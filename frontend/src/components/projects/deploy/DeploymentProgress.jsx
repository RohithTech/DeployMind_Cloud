import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  GitBranch,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { DeploymentLogs } from '@/components/projects/deploy/DeploymentLogs'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { normalizeDeploymentStatus } from '@/services/deployment.service'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

const PUBLISH_STAGES = [
  { id: 'preparing', label: 'Preparing your project' },
  { id: 'building', label: 'Building your website' },
  { id: 'publishing', label: 'Publishing your website' },
  { id: 'ready', label: 'Website ready' },
]

// Maps backend stageIndex (-1..4) honestly without inventing completed stages
const mapToUserStageIndex = (stageIndex) => {
  if (typeof stageIndex !== 'number' || stageIndex < 0) return -1
  if (stageIndex <= 1) return 0
  if (stageIndex === 2) return 1
  if (stageIndex === 3) return 2
  return 3
}

const formatElapsed = (seconds) => {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export const DeploymentProgress = ({
  project,
  deployment,
  startedAt,
  isPolling = false,
  pollError = null,
  logsState = null,
  previousAttempts = [],
  onRetryStatusCheck,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [techOpen, setTechOpen] = useState(false)

  useEffect(() => {
    if (!startedAt) return undefined
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const normalized = normalizeDeploymentStatus(deployment?.status)
  const userStageIndex = mapToUserStageIndex(normalized.stageIndex)
  const hasDetailedStage = userStageIndex >= 0
  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === deployment?.provider
  )
  const gh = project?.github || {}

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="space-y-5"
    >
      <section className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7">
        {/* Status header (aria-live scoped here only so log lines aren't announced) */}
        <div
          aria-live="polite"
          aria-busy={!normalized.isTerminal}
          className="flex flex-wrap items-start justify-between gap-4"
        >
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary ring-1 ring-violet-200/80">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-foreground">
                We&apos;re preparing to publish your website
              </h3>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {providerMeta?.name || deployment?.provider || 'Hosting platform'}{' '}
                {project?.detectedFramework
                  ? `· ${project.detectedFramework}`
                  : ''}
                {' · '}Publishing may take a few minutes.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <DeploymentStatusBadge status={deployment?.status} />
            {startedAt ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground tabular-nums">
                <Clock className="size-3.5" aria-hidden="true" />
                <span>{formatElapsed(elapsedSeconds)}</span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Honest indeterminate progress bar (no fabricated %) */}
        <div className="mt-6 space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <motion.div
              className="h-full w-2/5 rounded-full bg-primary/85"
              initial={prefersReducedMotion ? { x: '75%' } : { x: '-100%' }}
              animate={prefersReducedMotion ? { x: '75%' } : { x: '260%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 1.5, ease: 'easeInOut', repeat: Infinity }
              }
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {hasDetailedStage
                ? PUBLISH_STAGES[userStageIndex].label
                : 'Publishing your website...'}
            </span>
            <span>
              {isPolling ? 'Checking status...' : 'Updates automatically'}
            </span>
          </div>
        </div>

        {/* Responsive stage timeline: stacked on narrow/tablet screens, horizontal on lg+ */}
        {hasDetailedStage ? (
          <ol
            aria-label="Publishing progress stages"
            className="mt-6 flex flex-col gap-2 lg:grid lg:grid-cols-4 lg:gap-3"
          >
            {PUBLISH_STAGES.map((stage, index) => {
              const isCompleted =
                userStageIndex > index ||
                (normalized.isSuccess && index === PUBLISH_STAGES.length - 1)
              const isActive =
                userStageIndex === index && !normalized.isTerminal

              return (
                <li
                  key={stage.id}
                  aria-current={isActive ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs',
                    isCompleted
                      ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                      : isActive
                        ? 'border-primary/60 bg-accent/60 font-medium text-primary'
                        : 'border-border/70 bg-background/50 text-muted-foreground'
                  )}
                >
                  {isCompleted ? (
                    <CheckCircle2
                      className="size-4 shrink-0 text-success"
                      aria-hidden="true"
                    />
                  ) : isActive ? (
                    <Loader2
                      className="size-4 shrink-0 animate-spin text-primary"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border bg-white text-[10px] font-semibold"
                    >
                      {index + 1}
                    </span>
                  )}
                  <span className="leading-snug">{stage.label}</span>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="mt-5 rounded-lg border border-border/70 bg-background/60 px-3.5 py-2.5 text-xs text-muted-foreground">
            Waiting for detailed stage updates from the hosting platform.
          </p>
        )}

        {/* Monitoring temporary failure alert (never triggers another deploy!) */}
        {pollError ? (
          <div
            role="alert"
            className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/75 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-amber-900">
                  We cannot check progress right now
                </p>
                <p className="mt-0.5 leading-relaxed text-amber-800">
                  Your website may still be publishing. No new deployment was
                  started.
                </p>
              </div>
            </div>

            {onRetryStatusCheck ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryStatusCheck}
                className="h-9 shrink-0 gap-1.5 border-amber-300 bg-white text-amber-900 hover:bg-amber-50"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Check Status Again</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {previousAttempts.length > 0 ? (
          <p className="mt-4 text-xs text-muted-foreground">
            Retry attempt #{previousAttempts.length + 1}
          </p>
        ) : null}

        {/* Expandable technical details */}
        <div className="mt-5 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setTechOpen((prev) => !prev)}
            aria-expanded={techOpen}
            aria-controls="deploy-progress-tech-details"
            className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>View technical details</span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 transition-transform duration-150',
                techOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {techOpen ? (
            <dl
              id="deploy-progress-tech-details"
              className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-border/70 bg-background/60 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4"
            >
              <div className="min-w-0">
                <dt className="text-muted-foreground">Deployment ID</dt>
                <dd
                  className="mt-0.5 break-all font-mono text-foreground"
                >
                  {deployment?.deployId || '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Provider target</dt>
                <dd
                  className="mt-0.5 break-all font-mono text-foreground"
                >
                  {deployment?.targetId || '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Raw status</dt>
                <dd className="mt-0.5 break-all font-mono text-foreground">
                  {deployment?.rawStatus || deployment?.status || '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Repository</dt>
                <dd className="mt-0.5 inline-flex min-w-0 max-w-full items-center gap-1 font-medium text-foreground">
                  <GitBranch
                    className="size-3 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="break-all">
                    {gh.owner && gh.name
                      ? `${gh.owner}/${gh.name}`
                      : gh.name || '—'}
                  </span>
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      </section>

      {logsState ? (
        <DeploymentLogs
          logs={logsState.logs || []}
          lastSequence={logsState.lastSequence || 0}
          logsAvailable={logsState.logsAvailable}
          logsNote={logsState.logsNote}
          isFetching={logsState.isFetching}
          error={logsState.error}
          projectName={project?.name || deployment?.projectName || 'deployment'}
          deployId={deployment?.deployId || null}
          defaultExpanded={false}
        />
      ) : null}
    </motion.div>
  )
}

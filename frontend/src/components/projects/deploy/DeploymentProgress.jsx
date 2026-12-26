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

// Maps strictly to backend states:
// 0 = pending_enqueue | queued
// 1 = preparing
// 2 = building
// 3 = deploying
// 4 = live
const DEPLOYMENT_STAGES = [
  { id: 'queued', label: 'Queued' },
  { id: 'preparing', label: 'Preparing deployment' },
  { id: 'building', label: 'Provider build' },
  { id: 'deploying', label: 'Finalizing' },
  { id: 'live', label: 'Live' },
]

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
  onRetryStatusCheck,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [techOpen, setTechOpen] = useState(false)

  const referenceStart = deployment?.startedAt
    ? new Date(deployment.startedAt).getTime()
    : deployment?.queuedAt
      ? new Date(deployment.queuedAt).getTime()
      : deployment?.createdAt
        ? new Date(deployment.createdAt).getTime()
        : startedAt

  useEffect(() => {
    if (!referenceStart || !Number.isFinite(referenceStart)) return undefined
    const tick = () => {
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - referenceStart) / 1000))
      )
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [referenceStart])

  const normalized = normalizeDeploymentStatus(deployment?.status)
  const stageIndex = normalized.stageIndex
  const hasDetailedStage = stageIndex >= 0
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
      <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div
          aria-live="polite"
          aria-busy={!normalized.isTerminal}
          className="flex flex-wrap items-start justify-between gap-4"
        >
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary ring-1 ring-primary/20">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-foreground">
                {normalized.stageIndex === 0
                  ? 'Deployment queued'
                  : normalized.stageIndex === 1
                    ? 'Preparing cloud deployment'
                    : normalized.stageIndex === 2
                      ? 'Building on hosting provider'
                      : normalized.stageIndex === 3
                        ? 'Finalizing live website'
                        : 'Processing deployment'}
              </h3>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {providerMeta?.name || deployment?.provider || 'Cloud provider'}
                {project?.detectedFramework
                  ? ` · ${project.detectedFramework}`
                  : ''}
                {deployment?.versionNumber
                  ? ` · v${deployment.versionNumber}`
                  : ''}
                {' · '}You can safely refresh or close this page — deployment
                continues in the background.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <DeploymentStatusBadge status={deployment?.status} />
            {referenceStart ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground tabular-nums">
                <Clock className="size-3.5" aria-hidden="true" />
                <span>{formatElapsed(elapsedSeconds)}</span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Honest indeterminate progress bar — no invented percentages */}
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
                ? DEPLOYMENT_STAGES[Math.min(stageIndex, DEPLOYMENT_STAGES.length - 1)]
                    .label
                : 'Waiting for status update'}
            </span>
            <span>
              {isPolling ? 'Checking status...' : 'Updates automatically'}
            </span>
          </div>
        </div>

        {/* 5-stage honest timeline */}
        {hasDetailedStage ? (
          <ol
            aria-label="Deployment progress stages"
            className="mt-6 flex flex-col gap-2 lg:grid lg:grid-cols-5 lg:gap-2.5"
          >
            {DEPLOYMENT_STAGES.map((stage, index) => {
              const isCompleted =
                stageIndex > index ||
                (normalized.isSuccess && index === DEPLOYMENT_STAGES.length - 1)
              const isActive = stageIndex === index && !normalized.isTerminal

              return (
                <li
                  key={stage.id}
                  aria-current={isActive ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs',
                    isCompleted
                      ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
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
                      className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border bg-card text-[10px] font-semibold"
                    >
                      {index + 1}
                    </span>
                  )}
                  <span className="leading-snug">{stage.label}</span>
                </li>
              )
            })}
          </ol>
        ) : null}

        {pollError ? (
          <div
            role="alert"
            className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/75 p-4 dark:border-amber-900/60 dark:bg-amber-950/40 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400"
                aria-hidden="true"
              />
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  Temporary status check error
                </p>
                <p className="mt-0.5 leading-relaxed text-amber-800 dark:text-amber-300/90">
                  Your deployment may still be running in the background. No new
                  deployment was started.
                </p>
              </div>
            </div>

            {onRetryStatusCheck ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryStatusCheck}
                className="h-9 shrink-0 gap-1.5"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Check Status</span>
              </Button>
            ) : null}
          </div>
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
            <span>Technical details</span>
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
                <dd className="mt-0.5 break-all font-mono text-foreground">
                  {deployment?.deploymentId || '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Commit SHA</dt>
                <dd className="mt-0.5 break-all font-mono text-foreground">
                  {deployment?.commitSha
                    ? String(deployment.commitSha).slice(0, 7)
                    : '—'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">Provider status</dt>
                <dd className="mt-0.5 break-all font-mono text-foreground">
                  {deployment?.providerStatus || deployment?.status || '—'}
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
          isFetching={logsState.isFetching}
          isLoading={logsState.isLoading}
          error={logsState.error}
          projectName={project?.name || 'deployment'}
          deployId={deployment?.deploymentId || null}
          defaultExpanded
        />
      ) : null}
    </motion.div>
  )
}

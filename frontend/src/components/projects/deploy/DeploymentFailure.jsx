import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  FolderKanban,
  Loader2,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import { DeploymentLogs } from '@/components/projects/deploy/DeploymentLogs'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { sanitizeLogText } from '@/services/deployment.service'
import { getDeploymentGuidance } from '@/utils/deploymentGuidance'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const DeploymentFailure = ({
  mode = 'failed', // 'failed' | 'uncertain' | 'submission_error' | 'monitoring_unavailable'
  project = null,
  deployment = null,
  error = null,
  logsState = null,
  previousAttempts = [],
  canRetryDeployment = false,
  isRetryingDeployment = false,
  onRequestRetryDeployment,
  onBackToSelection,
  onRetryStatusCheck,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const [techOpen, setTechOpen] = useState(false)
  const isUncertain =
    mode === 'uncertain' || mode === 'monitoring_unavailable'
  const guidance = getDeploymentGuidance(mode, deployment, error)

  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === (deployment?.provider || null)
  )

  const sanitizedErrorDetail = sanitizeLogText(
    error?.message || deployment?.error || ''
  )

  const showLogs = Boolean(
    logsState &&
      (logsState.logs?.length > 0 ||
        deployment?.deployId ||
        logsState.error)
  )

  const technicalItems = [
    ...(error?.code ? [{ label: 'Error code', value: error.code, mono: true }] : []),
    ...(deployment?.deployId
      ? [{ label: 'Deployment ID', value: deployment.deployId, mono: true }]
      : []),
    ...(deployment?.rawStatus
      ? [{ label: 'Provider status', value: deployment.rawStatus, mono: true }]
      : []),
    ...(providerMeta?.name || deployment?.provider
      ? [
          {
            label: 'Hosting platform',
            value: providerMeta?.name || deployment.provider,
          },
        ]
      : []),
  ]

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
      <section
        role="alert"
        className={cn(
          'rounded-xl border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7',
          isUncertain ? 'border-amber-200' : 'border-destructive/25'
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className={cn(
                'flex size-12 shrink-0 items-center justify-center rounded-full ring-1',
                isUncertain
                  ? 'bg-amber-50 text-amber-700 ring-amber-200'
                  : 'bg-red-50 text-destructive ring-1 ring-red-200'
              )}
            >
              {isUncertain ? (
                <AlertTriangle className="size-6" aria-hidden="true" />
              ) : (
                <XCircle className="size-6" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {guidance.category}
              </p>
              <h3 className="mt-0.5 text-xl font-semibold tracking-tight text-foreground">
                {guidance.heading}
              </h3>
              <p className="mt-1 max-w-2xl break-words text-sm leading-relaxed text-muted-foreground">
                {guidance.explanation}
              </p>
            </div>
          </div>

          {deployment?.status ? (
            <DeploymentStatusBadge status={deployment.status} />
          ) : null}
        </div>

        {/* Practical next steps */}
        {Array.isArray(guidance.steps) && guidance.steps.length > 0 ? (
          <div className="mt-5 rounded-xl border border-border/70 bg-background/60 p-4">
            <h4 className="text-sm font-semibold text-foreground">
              What to try next
            </h4>
            <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {guidance.steps.map((step) => (
                <li key={step} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                  />
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {previousAttempts.length > 0 ? (
          <p className="mt-4 text-xs text-muted-foreground">
            Retry attempts made in this session: {previousAttempts.length}
          </p>
        ) : null}

        <p className="mt-3 text-xs text-muted-foreground">
          {canRetryDeployment
            ? 'Your project files on GitHub are safe. Selecting Try Again starts a new attempt without uploading your ZIP again.'
            : 'Your project files on GitHub remain safely saved.'}
        </p>

        {/* Expandable sanitized technical details */}
        {technicalItems.length > 0 || sanitizedErrorDetail ? (
          <div className="mt-5 border-t border-border/70 pt-3">
            <button
              type="button"
              onClick={() => setTechOpen((prev) => !prev)}
              aria-expanded={techOpen}
              aria-controls="deploy-failure-tech-details"
              className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>View Technical Details</span>
              <ChevronDown
                className={cn(
                  'size-4 shrink-0 transition-transform duration-150',
                  techOpen && 'rotate-180'
                )}
                aria-hidden="true"
              />
            </button>

            {techOpen ? (
              <div
                id="deploy-failure-tech-details"
                className="mt-3 space-y-3 rounded-lg border border-border/70 bg-background/60 p-4 text-xs"
              >
                {technicalItems.length > 0 ? (
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {technicalItems.map((item) => (
                      <div key={item.label} className="min-w-0">
                        <dt className="text-muted-foreground">{item.label}</dt>
                        <dd
                          className={
                            item.mono
                              ? 'mt-0.5 break-all font-mono text-foreground'
                              : 'mt-0.5 break-words font-medium text-foreground'
                          }
                          title={item.value}
                        >
                          {item.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}

                {sanitizedErrorDetail ? (
                  <div className="rounded-md border border-border bg-white p-3 font-mono text-[11px] break-all text-foreground">
                    {sanitizedErrorDetail}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {showLogs ? (
        <DeploymentLogs
          key={deployment?.deployId || 'failure-logs'}
          logs={logsState.logs || []}
          lastSequence={logsState.lastSequence || 0}
          logsAvailable={logsState.logsAvailable}
          logsNote={logsState.logsNote}
          isFetching={logsState.isFetching}
          error={logsState.error}
          projectName={project?.name || deployment?.projectName || 'deployment'}
          deployId={deployment?.deployId || null}
          defaultExpanded
        />
      ) : null}

      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-col gap-2 sm:flex-row">
          {onBackToSelection && !isUncertain ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={isRetryingDeployment}
              onClick={onBackToSelection}
              className="h-10 gap-1.5"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back to Platforms</span>
            </Button>
          ) : null}

          <Button
            variant="outline"
            size="lg"
            asChild
            className="h-10 gap-1.5"
          >
            <Link to="/projects">
              <FolderKanban className="size-4 text-primary" aria-hidden="true" />
              <span>View My Projects</span>
            </Link>
          </Button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          {onRetryStatusCheck && deployment?.deployId ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={isRetryingDeployment}
              onClick={onRetryStatusCheck}
              className="h-10 gap-1.5"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Check Status Again</span>
            </Button>
          ) : null}

          {canRetryDeployment && onRequestRetryDeployment ? (
            <Button
              type="button"
              size="lg"
              disabled={isRetryingDeployment}
              onClick={onRequestRetryDeployment}
              className="h-10 gap-1.5 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
            >
              {isRetryingDeployment ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="size-4" aria-hidden="true" />
              )}
              <span>Try Again</span>
            </Button>
          ) : null}
        </div>
      </div>
    </motion.div>
  )
}

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  FolderKanban,
  Lightbulb,
  RefreshCw,
  Terminal,
  XCircle,
} from 'lucide-react'
import { DeploymentLogs } from '@/components/projects/deploy/DeploymentLogs'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { sanitizeLogText } from '@/services/deployment.service'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const DeploymentFailure = ({
  mode = 'failed', // 'failed' | 'recovery_required' | 'submission_error' | 'duplicate_active'
  project = null,
  deployment = null,
  error = null,
  diagnosticErrors = [],
  logsState = null,
  onResumeExistingDeployment,
  onBackToSelection,
  onRetryStatusCheck,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const [techOpen, setTechOpen] = useState(false)

  const isWarning =
    mode === 'recovery_required' ||
    mode === 'duplicate_active' ||
    Boolean(error?.uncertainOutcome)

  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === (deployment?.provider || null)
  )

  const primaryMessage = sanitizeLogText(
    deployment?.lastError ||
      error?.message ||
      'The deployment did not complete successfully.'
  )

  const heading =
    mode === 'duplicate_active'
      ? 'An active deployment is already running'
      : mode === 'recovery_required'
        ? 'Deployment requires reconciliation'
        : mode === 'submission_error'
          ? 'Could not start deployment'
          : 'Deployment failed'

  const showLogs = Boolean(
    logsState &&
      (logsState.logs?.length > 0 || deployment?.deploymentId || logsState.error)
  )

  const technicalItems = [
    ...(deployment?.errorCode || error?.code
      ? [
          {
            label: 'Error code',
            value: deployment?.errorCode || error?.code,
            mono: true,
          },
        ]
      : []),
    ...(deployment?.deploymentId
      ? [
          {
            label: 'Deployment ID',
            value: deployment.deploymentId,
            mono: true,
          },
        ]
      : []),
    ...(deployment?.providerStatus
      ? [
          {
            label: 'Provider status',
            value: deployment.providerStatus,
            mono: true,
          },
        ]
      : []),
    ...(providerMeta?.name || deployment?.provider
      ? [
          {
            label: 'Cloud provider',
            value: providerMeta?.name || deployment.provider,
          },
        ]
      : []),
  ]

  const scrollToLogs = () => {
    const el = document.getElementById('deployment-logs-section')
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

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
          'rounded-xl border bg-card p-5 shadow-sm sm:p-7',
          isWarning
            ? 'border-amber-200 dark:border-amber-900/60'
            : 'border-destructive/30'
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className={cn(
                'flex size-12 shrink-0 items-center justify-center rounded-full ring-1',
                isWarning
                  ? 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900'
                  : 'bg-red-50 text-destructive ring-red-200 dark:bg-red-950/60 dark:ring-red-900'
              )}
            >
              {isWarning ? (
                <AlertTriangle className="size-6" aria-hidden="true" />
              ) : (
                <XCircle className="size-6" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {isWarning ? 'Action Needed' : 'Deployment Error'}
              </p>
              <h3 className="mt-0.5 text-xl font-semibold tracking-tight text-foreground">
                {heading}
              </h3>
              <p className="mt-1 max-w-2xl break-words text-sm leading-relaxed text-muted-foreground">
                {primaryMessage}
              </p>
            </div>
          </div>

          {deployment?.status ? (
            <DeploymentStatusBadge status={deployment.status} />
          ) : null}
        </div>

        {/* Rule-based diagnostics from GET /api/deployments/:deploymentId/errors */}
        {Array.isArray(diagnosticErrors) && diagnosticErrors.length > 0 ? (
          <div className="mt-5 space-y-3">
            {diagnosticErrors.map((diag) => (
              <div
                key={diag.id}
                className="rounded-xl border border-border bg-background/60 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {diag.errorCode}
                  </span>
                  <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium capitalize text-muted-foreground">
                    {String(diag.category || 'error').replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {diag.message}
                </p>
                {diag.suggestedAction ? (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-primary/20 bg-accent/50 px-3 py-2 text-xs text-foreground">
                    <Lightbulb
                      className="mt-0.5 size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-medium">Recommended:</strong>{' '}
                      {diag.suggestedAction}
                    </span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {mode === 'duplicate_active' && error?.existingDeploymentId ? (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
            <p className="min-w-0 flex-1 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
              Current active status:{' '}
              <strong className="font-semibold">
                {error.existingStatus || 'active'}
              </strong>
              . Resume tracking the existing deployment instead of starting a
              duplicate.
            </p>
            {onResumeExistingDeployment ? (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  onResumeExistingDeployment(error.existingDeploymentId)
                }
                className="h-9 bg-primary text-primary-foreground hover:bg-primary-hover"
              >
                Resume Tracking
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Expandable technical details */}
        {technicalItems.length > 0 ? (
          <div className="mt-5 border-t border-border/70 pt-3">
            <button
              type="button"
              onClick={() => setTechOpen((prev) => !prev)}
              aria-expanded={techOpen}
              aria-controls="deploy-failure-tech-details"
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
                id="deploy-failure-tech-details"
                className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-background/60 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4"
              >
                {technicalItems.map((item) => (
                  <div key={item.label} className="min-w-0">
                    <dt className="text-muted-foreground">{item.label}</dt>
                    <dd
                      className={
                        item.mono
                          ? 'mt-0.5 break-all font-mono text-foreground'
                          : 'mt-0.5 break-words font-medium text-foreground'
                      }
                    >
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        ) : null}
      </section>

      {showLogs ? (
        <DeploymentLogs
          key={deployment?.deploymentId || 'failure-logs'}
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

      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-col gap-2 sm:flex-row">
          {onBackToSelection && mode !== 'recovery_required' ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={onBackToSelection}
              className="h-10 gap-1.5"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Start New Deployment</span>
            </Button>
          ) : null}

          <Button variant="outline" size="lg" asChild className="h-10 gap-1.5">
            <Link to="/projects">
              <FolderKanban className="size-4 text-primary" aria-hidden="true" />
              <span>View My Projects</span>
            </Link>
          </Button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          {showLogs ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={scrollToLogs}
              className="h-10 gap-1.5"
            >
              <Terminal className="size-4" aria-hidden="true" />
              <span>View Logs</span>
            </Button>
          ) : null}

          {onRetryStatusCheck && deployment?.deploymentId ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={onRetryStatusCheck}
              className="h-10 gap-1.5"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Refresh Status</span>
            </Button>
          ) : null}
        </div>
      </div>
    </motion.div>
  )
}

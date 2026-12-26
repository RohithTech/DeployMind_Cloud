import { useState } from 'react'
import { format } from 'date-fns'
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  GitBranch,
  Lightbulb,
  Settings2,
  Terminal,
} from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { DeploymentFailure } from '@/components/projects/deploy/DeploymentFailure'
import { DeploymentLogs } from '@/components/projects/deploy/DeploymentLogs'
import { DeploymentProgress } from '@/components/projects/deploy/DeploymentProgress'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { DeploymentSuccess } from '@/components/projects/deploy/DeploymentSuccess'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { normalizeDeploymentStatus } from '@/services/deployment.service'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

const formatTimestamp = (value) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return format(date, 'MMM d, yyyy · h:mm a')
}

const formatDuration = (durationMs, timings) => {
  const ms =
    typeof timings?.totalDurationMs === 'number' && timings.totalDurationMs > 0
      ? timings.totalDurationMs
      : typeof durationMs === 'number' && durationMs > 0
        ? durationMs
        : null
  if (ms === null) return null
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

export const DeploymentDetailsWorkspace = ({
  project,
  deployment,
  startedAt,
  isPolling = false,
  pollError = null,
  logsState = null,
  diagnosticErrors = [],
  errorsLoading = false,
  onBackToSelection,
  onRetryStatusCheck,
}) => {
  const [activeTab, setActiveTab] = useState('overview')
  const [idCopied, setIdCopied] = useState(false)

  const norm = normalizeDeploymentStatus(deployment?.status)
  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === deployment?.provider
  )
  const safeLiveUrl = getSafeHttpUrl(deployment?.liveUrl)
  const durationLabel = formatDuration(
    deployment?.durationMs,
    deployment?.timings
  )
  const shortSha = deployment?.commitSha
    ? String(deployment.commitSha).slice(0, 7)
    : null
  const build = project?.buildConfig || {}
  const gh = project?.github || {}

  const handleCopyId = async () => {
    if (!deployment?.deploymentId || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(deployment.deploymentId)
      setIdCopied(true)
      window.setTimeout(() => setIdCopied(false), 1800)
    } catch {
      // Ignore clipboard failures cleanly
    }
  }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: Clock },
    {
      id: 'logs',
      label: 'Logs',
      icon: Terminal,
      badge: logsState?.logs?.length > 0 ? logsState.logs.length : null,
    },
    { id: 'configuration', label: 'Configuration', icon: Settings2 },
    {
      id: 'errors',
      label: 'Errors',
      icon: AlertCircle,
      badge: diagnosticErrors.length > 0 ? diagnosticErrors.length : null,
      badgeDestructive: diagnosticErrors.length > 0,
    },
  ]

  const renderTabContent = () => {
    if (activeTab === 'logs') {
      return (
        <DeploymentLogs
          logs={logsState?.logs || []}
          lastSequence={logsState?.lastSequence || 0}
          isFetching={logsState?.isFetching}
          isLoading={logsState?.isLoading}
          error={logsState?.error}
          projectName={project?.name || 'deployment'}
          deployId={deployment?.deploymentId || null}
          defaultExpanded
        />
      )
    }

    if (activeTab === 'configuration') {
      const configRows = [
        { label: 'Framework', value: project?.detectedFramework || '—' },
        { label: 'Project type', value: project?.projectType || '—' },
        { label: 'Package manager', value: build.packageManager || '—' },
        { label: 'Install command', value: build.installCommand || '—', mono: true },
        { label: 'Build command', value: build.buildCommand || '—', mono: true },
        { label: 'Output directory', value: build.outputDir || '—', mono: true },
        { label: 'Root directory', value: build.rootDirectory || '.', mono: true },
        { label: 'Runtime version', value: build.runtimeVersion || '—', mono: true },
        { label: 'GitHub repository', value: gh.owner && gh.name ? `${gh.owner}/${gh.name}` : gh.name || '—', mono: true },
        { label: 'Default branch', value: gh.defaultBranch || 'main', mono: true },
        { label: 'Commit SHA', value: deployment?.commitSha || '—', mono: true },
        { label: 'Provider service ID', value: deployment?.providerServiceId || '—', mono: true },
      ]

      return (
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
          <h3 className="text-sm font-semibold text-foreground">
            Deployment Configuration
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Read-only configuration snapshot associated with this project and
            deployment.
          </p>
          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {configRows.map((row) => (
              <div key={row.label} className="min-w-0">
                <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {row.label}
                </dt>
                <dd
                  className={cn(
                    'mt-1 break-all text-sm text-foreground',
                    row.mono && 'font-mono text-xs'
                  )}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )
    }

    if (activeTab === 'errors') {
      if (errorsLoading) {
        return (
          <div className="space-y-3 rounded-xl border border-border bg-card p-6">
            <div className="h-5 w-40 animate-pulse rounded bg-secondary" />
            <div className="h-16 w-full animate-pulse rounded-lg bg-secondary" />
          </div>
        )
      }

      if (diagnosticErrors.length === 0) {
        return (
          <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No errors recorded for this deployment
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Structured rule-based diagnostics appear here when a deployment
              fails or requires reconciliation.
            </p>
          </div>
        )
      }

      return (
        <div className="space-y-3">
          {diagnosticErrors.map((diag) => (
            <section
              key={diag.id}
              className="rounded-xl border border-border bg-card p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-foreground">
                  {diag.errorCode}
                </span>
                <Badge variant="outline" className="text-[11px] capitalize">
                  {String(diag.category || 'error').replace(/_/g, ' ')}
                </Badge>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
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
            </section>
          ))}
        </div>
      )
    }

    // Overview tab
    if (norm.isSuccess) {
      return (
        <DeploymentSuccess
          project={project}
          deployment={deployment}
          logsState={logsState}
        />
      )
    }

    if (norm.isFailure || norm.isCancelled || norm.isRecoveryRequired) {
      return (
        <DeploymentFailure
          mode={norm.isRecoveryRequired ? 'recovery_required' : 'failed'}
          project={project}
          deployment={deployment}
          error={
            deployment?.lastError
              ? { code: deployment.errorCode, message: deployment.lastError }
              : null
          }
          diagnosticErrors={diagnosticErrors}
          logsState={logsState}
          onBackToSelection={onBackToSelection}
          onRetryStatusCheck={onRetryStatusCheck}
        />
      )
    }

    return (
      <DeploymentProgress
        project={project}
        deployment={deployment}
        startedAt={startedAt}
        isPolling={isPolling}
        pollError={pollError}
        logsState={logsState}
        onRetryStatusCheck={onRetryStatusCheck}
      />
    )
  }

  return (
    <div className="space-y-5">
      {/* Compact Metadata Header */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <HostingProviderLogo
                provider={deployment?.provider}
                className="size-5 shrink-0"
              />
              <span className="text-sm font-semibold text-foreground">
                {providerMeta?.name || deployment?.provider || 'Cloud Provider'}
              </span>
              <DeploymentStatusBadge status={deployment?.status} />
              {deployment?.versionNumber ? (
                <Badge variant="outline" className="font-mono text-xs">
                  v{deployment.versionNumber}
                </Badge>
              ) : null}
              {shortSha ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                  <GitBranch className="size-3" aria-hidden="true" />
                  {shortSha}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-mono">
                <span>ID: {String(deployment?.deploymentId || '').slice(0, 10)}…</span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  aria-label="Copy full deployment ID"
                  className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  {idCopied ? (
                    <Check className="size-3 text-success" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3" aria-hidden="true" />
                  )}
                </button>
              </span>
              <span>
                Started: {formatTimestamp(deployment?.startedAt || deployment?.queuedAt || deployment?.createdAt)}
              </span>
              {deployment?.completedAt ? (
                <span>Completed: {formatTimestamp(deployment.completedAt)}</span>
              ) : null}
              {durationLabel ? <span>Duration: {durationLabel}</span> : null}
            </div>
          </div>

          {safeLiveUrl && norm.isSuccess ? (
            <Button size="sm" asChild className="h-9 gap-1.5 bg-primary text-primary-foreground hover:bg-primary-hover">
              <a href={safeLiveUrl} target="_blank" rel="noopener noreferrer">
                <span>Open Website</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </Button>
          ) : null}
        </div>
      </section>

      {/* Accessible Underline Tabs */}
      <div
        role="tablist"
        aria-label="Deployment details sections"
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.badge !== null && tab.badge !== undefined ? (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                    tab.badgeDestructive
                      ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                      : 'bg-secondary text-muted-foreground'
                  )}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Tab Panel */}
      <div role="tabpanel">{renderTabContent()}</div>
    </div>
  )
}

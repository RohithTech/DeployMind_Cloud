import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react'
import { DeploymentOverviewCards } from '@/components/deployments/DeploymentOverviewCards'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  useDeploymentOverviewStats,
  useDeployments,
} from '@/hooks/useDeployments'
import { useProjects } from '@/hooks/useProjects'
import {
  useCancelStagedOperation,
  useRetryStagedOperation,
  useStagedOperations,
} from '@/hooks/useStagedUploads'
import { normalizeDeploymentStatus } from '@/services/deployment.service'
import {
  STAGED_STATUS_LABELS,
  isStagedStatusActive,
} from '@/services/stagedUpload.service'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

const PROVIDER_FILTERS = [
  { value: '', label: 'All providers' },
  { value: 'render', label: 'Render' },
  { value: 'cloudflare', label: 'Cloudflare Pages' },
]

const STATUS_FILTERS = [
  { value: '', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'preparing', label: 'Preparing' },
  { value: 'building', label: 'Building' },
  { value: 'deploying', label: 'Finalizing' },
  { value: 'live', label: 'Live' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'recovery_required', label: 'Needs reconciliation' },
]

const formatRelativeTime = (iso) => {
  if (!iso) return '—'
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  )
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(iso).toLocaleDateString()
}

const formatDuration = (durationMs, timings) => {
  const ms =
    typeof timings?.totalDurationMs === 'number' && timings.totalDurationMs > 0
      ? timings.totalDurationMs
      : typeof durationMs === 'number' && durationMs > 0
        ? durationMs
        : null
  if (ms === null) return '—'
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

export const Deployments = () => {
  const prefersReducedMotion = useReducedMotion()
  const [page, setPage] = useState(1)
  const [providerFilter, setProviderFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [copiedId, setCopiedId] = useState(null)

  const statsQuery = useDeploymentOverviewStats()
  const deploymentsQuery = useDeployments({
    page,
    limit: 15,
    provider: providerFilter || null,
    status: statusFilter || null,
  })
  const projectsQuery = useProjects({ limit: 100 })
  const stagedQuery = useStagedOperations({ limit: 20 })
  const retryMutation = useRetryStagedOperation()
  const cancelMutation = useCancelStagedOperation()

  const projectNameById = useMemo(() => {
    const map = new Map()
    for (const proj of projectsQuery.data?.projects || []) {
      if (proj?.id && proj?.name) {
        map.set(String(proj.id), proj.name)
      }
    }
    return map
  }, [projectsQuery.data?.projects])

  const cloudDeployments = deploymentsQuery.data?.deployments || []
  const pagination = deploymentsQuery.data?.pagination || {
    page: 1,
    total: 0,
    totalPages: 0,
  }

  const activeStagedOps = (stagedQuery.data?.operations || []).filter((op) =>
    [
      'uploaded',
      'analysis_queued',
      'analyzing',
      'ready',
      'repository_queued',
      'consuming',
      'analysis_failed',
      'retryable_failed',
      'failed',
    ].includes(op.status)
  )

  const hasFilters = Boolean(providerFilter || statusFilter)

  const handleRefreshAll = () => {
    statsQuery.refetch()
    deploymentsQuery.refetch()
    stagedQuery.refetch()
  }

  const handleCopyId = async (deploymentId) => {
    if (!deploymentId || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(deploymentId)
      setCopiedId(deploymentId)
      window.setTimeout(() => {
        setCopiedId((current) => (current === deploymentId ? null : current))
      }, 1800)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const resetFilters = () => {
    setProviderFilter('')
    setStatusFilter('')
    setPage(1)
  }

  const renderProjectLabel = (projectId) =>
    projectNameById.get(String(projectId)) ||
    `Project ${String(projectId || '').slice(-6)}`

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
      className="mx-auto w-full max-w-[1440px] space-y-6"
    >
      {/* Page Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Deployments
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Track cloud deployment history, status, build logs, and live URLs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={deploymentsQuery.isFetching || statsQuery.isFetching}
            onClick={handleRefreshAll}
            className="h-9 gap-1.5"
          >
            <RefreshCw
              className={`size-3.5 ${
                deploymentsQuery.isFetching || statsQuery.isFetching
                  ? 'animate-spin'
                  : ''
              }`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
          <Button size="sm" asChild className="h-9 gap-1.5">
            <Link to="/projects">
              <Plus className="size-4" aria-hidden="true" />
              <span>New Deployment</span>
            </Link>
          </Button>
        </div>
      </header>

      {/* Honest Global Deployment Overview Stats */}
      <DeploymentOverviewCards
        stats={statsQuery.data}
        isLoading={statsQuery.isLoading}
        isError={statsQuery.isError}
      />

      {/* Compact Background Project Processing Banner (only when active/failed) */}
      {activeStagedOps.length > 0 ? (
        <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Pending Project Uploads ({activeStagedOps.length})
            </h2>
          </div>
          <div className="divide-y divide-border">
            {activeStagedOps.map((op) => {
              const active = isStagedStatusActive(op.status)
              const failed = ['analysis_failed', 'retryable_failed', 'failed'].includes(
                op.status
              )
              const label = STAGED_STATUS_LABELS[op.status] || op.status
              const displayName =
                typeof op.originalFilename === 'string'
                  ? op.originalFilename.replace(/\.zip$/i, '')
                  : 'Project'

              return (
                <div
                  key={op.uploadId}
                  className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                    {active ? (
                      <Loader2
                        className="size-3.5 shrink-0 animate-spin text-primary"
                        aria-hidden="true"
                      />
                    ) : failed ? (
                      <AlertCircle
                        className="size-3.5 shrink-0 text-destructive"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="truncate font-medium text-foreground">
                      {displayName}
                    </span>
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {label}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatRelativeTime(op.updatedAt || op.createdAt)}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {['analysis_failed', 'retryable_failed'].includes(op.status) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={retryMutation.isPending}
                        onClick={() => retryMutation.mutate(op.uploadId)}
                        className="h-8 text-xs"
                      >
                        Retry
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={cancelMutation.isPending}
                      onClick={() => cancelMutation.mutate(op.uploadId)}
                      className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button size="sm" variant="secondary" asChild className="h-8 text-xs">
                      <Link
                        to={`/projects/new?uploadId=${encodeURIComponent(op.uploadId)}`}
                      >
                        <span>{op.status === 'ready' ? 'Review' : 'Open'}</span>
                        <ArrowRight className="ml-1 size-3" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {/* Deployment History Workspace */}
      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        {/* Toolbar (only backend-supported provider & status filters) */}
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Deployment History
            </h2>
            <Badge variant="secondary" className="text-xs tabular-nums">
              {pagination.total}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter deployments by provider"
              value={providerFilter}
              onChange={(e) => {
                setProviderFilter(e.target.value)
                setPage(1)
              }}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {PROVIDER_FILTERS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter deployments by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {STATUS_FILTERS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            {hasFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                className="h-8 gap-1 px-2 text-xs text-muted-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
                <span>Clear</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* Body */}
        {deploymentsQuery.isLoading ? (
          <div className="space-y-3 p-4">
            {[1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-12 w-full animate-pulse rounded-lg bg-secondary"
              />
            ))}
          </div>
        ) : deploymentsQuery.isError ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <AlertCircle
              className="size-6 text-destructive"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-medium text-foreground">
              Failed to load deployment history
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              {deploymentsQuery.error?.message ||
                'Unable to reach the deployments API.'}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => deploymentsQuery.refetch()}
              className="mt-4"
            >
              Try Again
            </Button>
          </div>
        ) : cloudDeployments.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <div className="flex size-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
              <Rocket className="size-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-medium text-foreground">
              {hasFilters
                ? 'No deployments match your filters'
                : 'No cloud deployments yet'}
            </p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              {hasFilters
                ? 'Try clearing your provider or status filters to see all deployments.'
                : 'Select a project and deploy it to Render or Cloudflare Pages to track it here.'}
            </p>
            {hasFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetFilters}
                className="mt-4"
              >
                Clear Filters
              </Button>
            ) : (
              <Button size="sm" asChild className="mt-4">
                <Link to="/projects">Go to Projects</Link>
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-background/60 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-3">Project</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Version</th>
                    <th className="px-4 py-3">Commit</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cloudDeployments.map((dep) => {
                    const providerMeta = PROVIDER_DEFINITIONS.find(
                      (p) => p.id === dep.provider
                    )
                    const norm = normalizeDeploymentStatus(dep.status)
                    const safeLiveUrl = getSafeHttpUrl(dep.liveUrl)
                    const shortSha = dep.commitSha
                      ? String(dep.commitSha).slice(0, 7)
                      : '—'
                    const trackUrl = `/projects/${encodeURIComponent(
                      dep.projectId
                    )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

                    return (
                      <tr
                        key={dep.deploymentId}
                        className="transition-colors hover:bg-background/50"
                      >
                        <td className="px-4 py-3 font-medium text-foreground">
                          <Link
                            to={trackUrl}
                            className="hover:text-primary hover:underline"
                          >
                            {renderProjectLabel(dep.projectId)}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                            <HostingProviderLogo
                              provider={dep.provider}
                              className="size-4 shrink-0"
                            />
                            {providerMeta?.name || dep.provider}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <DeploymentStatusBadge status={dep.status} />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                          {dep.versionNumber ? `v${dep.versionNumber}` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
                            <GitBranch className="size-3" aria-hidden="true" />
                            {shortSha}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                          {formatDuration(dep.durationMs, dep.timings)}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatRelativeTime(dep.createdAt || dep.updatedAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCopyId(dep.deploymentId)}
                              aria-label="Copy deployment ID"
                              title="Copy deployment ID"
                              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                            >
                              {copiedId === dep.deploymentId ? (
                                <Check
                                  className="size-3.5 text-success"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Copy className="size-3.5" aria-hidden="true" />
                              )}
                            </Button>

                            {safeLiveUrl && norm.isSuccess ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                asChild
                                aria-label="Open live website"
                                title="Open live website"
                                className="h-8 w-8 p-0 text-muted-foreground hover:text-primary"
                              >
                                <a
                                  href={safeLiveUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <ExternalLink
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                </a>
                              </Button>
                            ) : null}

                            <Button
                              size="sm"
                              variant="secondary"
                              asChild
                              className="h-8 px-2.5 text-xs"
                            >
                              <Link to={trackUrl}>
                                {norm.isTerminal ? 'Details' : 'Track'}
                              </Link>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="divide-y divide-border md:hidden">
              {cloudDeployments.map((dep) => {
                const providerMeta = PROVIDER_DEFINITIONS.find(
                  (p) => p.id === dep.provider
                )
                const norm = normalizeDeploymentStatus(dep.status)
                const safeLiveUrl = getSafeHttpUrl(dep.liveUrl)
                const shortSha = dep.commitSha
                  ? String(dep.commitSha).slice(0, 7)
                  : null
                const trackUrl = `/projects/${encodeURIComponent(
                  dep.projectId
                )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

                return (
                  <div key={dep.deploymentId} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          to={trackUrl}
                          className="block truncate text-sm font-medium text-foreground hover:text-primary"
                        >
                          {renderProjectLabel(dep.projectId)}
                        </Link>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <HostingProviderLogo
                            provider={dep.provider}
                            className="size-3.5 shrink-0"
                          />
                          <span>{providerMeta?.name || dep.provider}</span>
                          {dep.versionNumber ? (
                            <span className="font-mono">· v{dep.versionNumber}</span>
                          ) : null}
                          {shortSha ? (
                            <span className="font-mono">· {shortSha}</span>
                          ) : null}
                        </div>
                      </div>
                      <DeploymentStatusBadge status={dep.status} />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {formatDuration(dep.durationMs, dep.timings)} ·{' '}
                        {formatRelativeTime(dep.createdAt || dep.updatedAt)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {safeLiveUrl && norm.isSuccess ? (
                          <Button size="sm" variant="outline" asChild className="h-8 px-2.5 text-xs">
                            <a
                              href={safeLiveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Open
                            </a>
                          </Button>
                        ) : null}
                        <Button size="sm" variant="secondary" asChild className="h-8 px-2.5 text-xs">
                          <Link to={trackUrl}>
                            {norm.isTerminal ? 'Details' : 'Track'}
                          </Link>
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Pagination */}
            {pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ·{' '}
                  {pagination.total.toLocaleString()} total
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                    className="h-8 px-2"
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={page >= pagination.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(pagination.totalPages, p + 1))
                    }
                    aria-label="Next page"
                    className="h-8 px-2"
                  >
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </motion.div>
  )
}

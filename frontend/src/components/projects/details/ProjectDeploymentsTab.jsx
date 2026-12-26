import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDistanceToNow, isValid, parseISO } from 'date-fns'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  RefreshCw,
  Rocket,
} from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useDeployments } from '@/hooks/useDeployments'
import { normalizeDeploymentStatus } from '@/services/deployment.service'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

const formatRelative = (value) => {
  if (!value) return '—'
  const date = typeof value === 'string' ? parseISO(value) : new Date(value)
  if (!isValid(date)) return '—'
  return formatDistanceToNow(date, { addSuffix: true })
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

export const ProjectDeploymentsTab = ({ projectId, canDeploy = false }) => {
  const [page, setPage] = useState(1)
  const deploymentsQuery = useDeployments({
    projectId,
    page,
    limit: 15,
    enabled: Boolean(projectId),
  })

  const items = deploymentsQuery.data?.deployments || []
  const pagination = deploymentsQuery.data?.pagination || {
    page: 1,
    total: 0,
    totalPages: 0,
  }

  return (
    <section
      aria-labelledby="project-deployments-heading"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2">
          <h2
            id="project-deployments-heading"
            className="text-base font-semibold text-foreground"
          >
            Deployments
          </h2>
          <Badge variant="secondary" className="text-xs tabular-nums">
            {pagination.total}
          </Badge>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={deploymentsQuery.isFetching}
          onClick={() => deploymentsQuery.refetch()}
          className="h-8 gap-1.5 text-xs"
        >
          <RefreshCw
            className={`size-3.5 ${deploymentsQuery.isFetching ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </Button>
      </div>

      {deploymentsQuery.isLoading ? (
        <div className="space-y-3 p-4 sm:p-5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-12 w-full animate-pulse rounded-lg bg-secondary"
            />
          ))}
        </div>
      ) : deploymentsQuery.isError ? (
        <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
          <AlertCircle className="size-6 text-destructive" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-foreground">
            Failed to load project deployments
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {deploymentsQuery.error?.message ||
              'Unable to fetch deployments for this project.'}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => deploymentsQuery.refetch()}
            className="mt-4"
          >
            Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
            <Rocket className="size-5" aria-hidden="true" />
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">
            No deployments for this project yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            Deploy this project to Render or Cloudflare Pages to view its
            history, status, and build logs here.
          </p>
          {canDeploy && projectId ? (
            <Button size="sm" asChild className="mt-4 gap-1.5">
              <Link to={`/projects/${encodeURIComponent(projectId)}/deploy`}>
                <Rocket className="size-3.5" aria-hidden="true" />
                <span>Deploy Project</span>
              </Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-background/60 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-3">Provider</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Commit</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((dep) => {
                  const providerMeta = PROVIDER_DEFINITIONS.find(
                    (p) => p.id === dep.provider
                  )
                  const norm = normalizeDeploymentStatus(dep.status)
                  const safeLiveUrl = getSafeHttpUrl(dep.liveUrl)
                  const shortSha = dep.commitSha
                    ? String(dep.commitSha).slice(0, 7)
                    : '—'
                  const trackUrl = `/projects/${encodeURIComponent(
                    projectId
                  )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

                  return (
                    <tr
                      key={dep.deploymentId}
                      className="transition-colors hover:bg-background/50"
                    >
                      <td className="px-5 py-3">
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
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {formatRelative(dep.createdAt || dep.updatedAt)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {safeLiveUrl && norm.isSuccess ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              asChild
                              aria-label="Open live website"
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

          <div className="divide-y divide-border md:hidden">
            {items.map((dep) => {
              const providerMeta = PROVIDER_DEFINITIONS.find(
                (p) => p.id === dep.provider
              )
              const norm = normalizeDeploymentStatus(dep.status)
              const safeLiveUrl = getSafeHttpUrl(dep.liveUrl)
              const shortSha = dep.commitSha
                ? String(dep.commitSha).slice(0, 7)
                : null
              const trackUrl = `/projects/${encodeURIComponent(
                projectId
              )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

              return (
                <div key={dep.deploymentId} className="space-y-2 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
                      <HostingProviderLogo
                        provider={dep.provider}
                        className="size-4 shrink-0"
                      />
                      {providerMeta?.name || dep.provider}
                      {dep.versionNumber ? (
                        <span className="font-mono text-xs text-muted-foreground">
                          v{dep.versionNumber}
                        </span>
                      ) : null}
                    </span>
                    <DeploymentStatusBadge status={dep.status} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {shortSha ? `${shortSha} · ` : ''}
                      {formatRelative(dep.createdAt || dep.updatedAt)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {safeLiveUrl && norm.isSuccess ? (
                        <Button size="sm" variant="outline" asChild className="h-7 px-2 text-xs">
                          <a
                            href={safeLiveUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Open
                          </a>
                        </Button>
                      ) : null}
                      <Button size="sm" variant="secondary" asChild className="h-7 px-2.5 text-xs">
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

          {pagination.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
              <span>
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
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
  )
}

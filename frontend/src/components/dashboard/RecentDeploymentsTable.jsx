import { Link } from 'react-router-dom'
import { formatDistanceToNow, isValid, parseISO } from 'date-fns'
import { AlertCircle, ArrowRight, ExternalLink, Rocket } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Button } from '@/components/ui/button'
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

export const RecentDeploymentsTable = ({
  deployments = [],
  projectNameById = new Map(),
  isLoading = false,
  isError = false,
  error = null,
}) => {
  return (
    <section
      aria-labelledby="recent-deployments-heading"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h3
            id="recent-deployments-heading"
            className="text-base font-semibold text-foreground"
          >
            Recent deployments
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Latest cloud deployments across Render and Cloudflare Pages.
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          asChild
          className="h-8 gap-1 text-primary hover:bg-accent hover:text-primary-hover"
        >
          <Link to="/deployments">
            <span>View All</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3 p-5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-11 w-full animate-pulse rounded-lg bg-secondary"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
          <AlertCircle className="size-6 text-destructive" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-foreground">
            Unable to load recent deployments
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {error?.message || 'Check your connection and try again.'}
          </p>
        </div>
      ) : deployments.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            <Rocket className="size-5" aria-hidden="true" />
          </div>
          <p className="mt-2.5 text-sm font-medium text-foreground">
            No deployments yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            Deploy one of your projects to see its live status and history here.
          </p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-background/60 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-3">Project</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Deployed</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {deployments.map((dep) => {
                  const providerMeta = PROVIDER_DEFINITIONS.find(
                    (p) => p.id === dep.provider
                  )
                  const norm = normalizeDeploymentStatus(dep.status)
                  const safeLiveUrl = getSafeHttpUrl(dep.liveUrl)
                  const projectName =
                    projectNameById.get(String(dep.projectId)) ||
                    `Project ${String(dep.projectId || '').slice(-6)}`
                  const trackUrl = `/projects/${encodeURIComponent(
                    dep.projectId
                  )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

                  return (
                    <tr
                      key={dep.deploymentId}
                      className="transition-colors hover:bg-background/50"
                    >
                      <td className="px-5 py-3 font-medium text-foreground">
                        <Link
                          to={trackUrl}
                          className="hover:text-primary hover:underline"
                        >
                          {projectName}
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
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                        {dep.versionNumber ? `v${dep.versionNumber}` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <DeploymentStatusBadge status={dep.status} />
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

          {/* Mobile cards */}
          <ul className="divide-y divide-border md:hidden">
            {deployments.map((dep) => {
              const providerMeta = PROVIDER_DEFINITIONS.find(
                (p) => p.id === dep.provider
              )
              const norm = normalizeDeploymentStatus(dep.status)
              const projectName =
                projectNameById.get(String(dep.projectId)) ||
                `Project ${String(dep.projectId || '').slice(-6)}`
              const trackUrl = `/projects/${encodeURIComponent(
                dep.projectId
              )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

              return (
                <li key={dep.deploymentId} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={trackUrl}
                        className="block truncate text-sm font-medium text-foreground"
                      >
                        {projectName}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {providerMeta?.name || dep.provider}
                        {dep.versionNumber ? ` · v${dep.versionNumber}` : ''}
                      </p>
                    </div>
                    <DeploymentStatusBadge status={dep.status} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{formatRelative(dep.createdAt || dep.updatedAt)}</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      asChild
                      className="h-7 px-2.5 text-xs"
                    >
                      <Link to={trackUrl}>
                        {norm.isTerminal ? 'Details' : 'Track'}
                      </Link>
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

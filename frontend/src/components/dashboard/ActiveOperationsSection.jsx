import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Loader2 } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  STAGED_STATUS_LABELS,
  isStagedStatusActive,
} from '@/services/stagedUpload.service'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const ActiveOperationsSection = ({
  stagedOperations = [],
  activeDeployments = [],
  projectNameById = new Map(),
}) => {
  const activeStaged = stagedOperations.filter((op) =>
    [
      'uploaded',
      'analysis_queued',
      'analyzing',
      'ready',
      'repository_queued',
      'consuming',
    ].includes(op.status)
  )

  const totalCount = activeStaged.length + activeDeployments.length
  if (totalCount === 0) {
    return null
  }

  return (
    <section
      aria-labelledby="active-operations-heading"
      className="overflow-hidden rounded-xl border border-primary/25 bg-card shadow-sm"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <h3
            id="active-operations-heading"
            className="text-sm font-semibold text-foreground"
          >
            Active Operations
          </h3>
          <Badge variant="secondary" className="text-xs tabular-nums">
            {totalCount}
          </Badge>
        </div>
        <span className="text-xs text-muted-foreground">
          Running in background
        </span>
      </div>

      <div className="divide-y divide-border">
        {activeDeployments.map((dep) => {
          const providerMeta = PROVIDER_DEFINITIONS.find(
            (p) => p.id === dep.provider
          )
          const projectName =
            projectNameById.get(String(dep.projectId)) ||
            `Project ${String(dep.projectId || '').slice(-6)}`
          const isRecovery = dep.status === 'recovery_required'
          const trackUrl = `/projects/${encodeURIComponent(
            dep.projectId
          )}/deploy?deploymentId=${encodeURIComponent(dep.deploymentId)}`

          return (
            <div
              key={dep.deploymentId}
              className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {isRecovery ? (
                  <AlertTriangle
                    className="size-4 shrink-0 text-amber-500"
                    aria-hidden="true"
                  />
                ) : (
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-primary"
                    aria-hidden="true"
                  />
                )}
                <HostingProviderLogo
                  provider={dep.provider}
                  className="size-4 shrink-0"
                />
                <span className="truncate text-sm font-medium text-foreground">
                  {projectName}
                </span>
                <span className="text-xs text-muted-foreground">
                  · {providerMeta?.name || dep.provider}
                </span>
                <DeploymentStatusBadge status={dep.status} />
              </div>

              <Button size="sm" variant="secondary" asChild className="h-8 shrink-0 gap-1 text-xs">
                <Link to={trackUrl}>
                  <span>{isRecovery ? 'View Details' : 'Resume Tracking'}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          )
        })}

        {activeStaged.map((op) => {
          const active = isStagedStatusActive(op.status)
          const label = STAGED_STATUS_LABELS[op.status] || op.status
          const displayName =
            typeof op.originalFilename === 'string'
              ? op.originalFilename.replace(/\.zip$/i, '')
              : 'Project upload'

          return (
            <div
              key={op.uploadId}
              className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {active ? (
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-primary"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="truncate text-sm font-medium text-foreground">
                  {displayName}
                </span>
                <Badge variant="outline" className="text-[11px] font-normal">
                  {label}
                </Badge>
                {op.detectedFramework ? (
                  <span className="text-xs text-muted-foreground">
                    · {op.detectedFramework}
                  </span>
                ) : null}
              </div>

              <Button size="sm" variant="secondary" asChild className="h-8 shrink-0 gap-1 text-xs">
                <Link
                  to={`/projects/new?uploadId=${encodeURIComponent(op.uploadId)}`}
                >
                  <span>{op.status === 'ready' ? 'Review Config' : 'Resume'}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

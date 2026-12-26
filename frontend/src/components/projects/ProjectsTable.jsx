import { Link } from 'react-router-dom'
import { ExternalLink, GitBranch, Pin, Rocket } from 'lucide-react'
import { HostingProviderBadges } from '@/components/projects/HostingProviderBadge'
import { ProjectActionsMenu } from '@/components/projects/ProjectActionsMenu'
import { ProjectLifecycleBadge } from '@/components/projects/ProjectLifecycleBadge'
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  formatDisplayHost,
  formatExactDateTime,
  formatRelativeDate,
  getProjectDeployEligibility,
} from '@/utils/projectFormat'

export const ProjectsTableSkeleton = ({ rows = 5 }) => (
  <div
    role="status"
    aria-live="polite"
    className="hidden overflow-x-auto xl:block"
  >
    <span className="sr-only">Loading projects table</span>
    <table className="w-full border-collapse text-left text-sm">
      <thead>
        <tr className="border-b border-border bg-background/60 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <th scope="col" className="px-5 py-3">
            Project
          </th>
          <th scope="col" className="px-4 py-3">
            Technology
          </th>
          <th scope="col" className="px-4 py-3">
            Hosting
          </th>
          <th scope="col" className="px-4 py-3">
            Project status
          </th>
          <th scope="col" className="px-4 py-3">
            Last updated
          </th>
          <th scope="col" className="px-5 py-3 text-right">
            Actions
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, index) => (
          <tr key={index}>
            <td className="px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="size-9 shrink-0 animate-pulse rounded-lg bg-secondary" />
                <div className="space-y-1.5">
                  <div className="h-4 w-36 animate-pulse rounded bg-secondary" />
                  <div className="h-3 w-44 animate-pulse rounded bg-secondary" />
                </div>
              </div>
            </td>
            <td className="px-4 py-4">
              <div className="h-4 w-24 animate-pulse rounded bg-secondary" />
            </td>
            <td className="px-4 py-4">
              <div className="h-4 w-24 animate-pulse rounded bg-secondary" />
            </td>
            <td className="px-4 py-4">
              <div className="h-5 w-20 animate-pulse rounded-full bg-secondary" />
            </td>
            <td className="px-4 py-4">
              <div className="h-4 w-24 animate-pulse rounded bg-secondary" />
            </td>
            <td className="px-5 py-4 text-right">
              <div className="ml-auto flex justify-end gap-2">
                <div className="h-8 w-20 animate-pulse rounded-lg bg-secondary" />
                <div className="size-8 animate-pulse rounded-md bg-secondary" />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

export const ProjectsTable = ({
  projects = [],
  onEditProject,
  onTogglePin,
  pinningProjectId = null,
  onRestoreProject,
  onDeleteProject,
}) => {
  const hasRealDeploymentStatus = projects.some(
    (p) => p.status && p.status !== 'unknown'
  )

  return (
    <div className="hidden overflow-x-auto xl:block">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-background/60 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <th scope="col" className="px-5 py-3">
              Project
            </th>
            <th scope="col" className="px-4 py-3">
              Technology
            </th>
            <th scope="col" className="px-4 py-3">
              Hosting
            </th>
            <th scope="col" className="px-4 py-3">
              Project status
            </th>
            {hasRealDeploymentStatus ? (
              <th scope="col" className="px-4 py-3">
                Deployment
              </th>
            ) : null}
            <th scope="col" className="px-4 py-3">
              Last updated
            </th>
            <th scope="col" className="px-5 py-3 text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {projects.map((project, index) => {
            const key = project.id ?? project.name ?? `project-row-${index}`
            const primaryLink = project.websiteUrl || project.githubUrl
            const isWebsiteLink = Boolean(project.websiteUrl)
            const linkLabel = primaryLink ? formatDisplayHost(primaryLink) : null
            const exactDate = formatExactDateTime(project.updatedAt)
            const relativeDate = formatRelativeDate(project.updatedAt)
            const eligibility = getProjectDeployEligibility(project)

            return (
              <tr
                key={key}
                className={
                  project.isPinned
                    ? 'h-[72px] bg-accent/20 transition-colors hover:bg-accent/35'
                    : 'h-[72px] transition-colors hover:bg-background/70'
                }
              >
                <td className="max-w-[300px] px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <TechnologyIcon framework={project.framework} variant="avatar" />

                    <div className="min-w-0">
                      {project.id ? (
                        <Link
                          to={`/projects/${encodeURIComponent(project.id)}`}
                          className="inline-flex max-w-full items-center gap-1.5 break-all font-medium text-foreground transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {project.isPinned ? (
                            <Pin
                              className="size-3.5 shrink-0 text-primary"
                              aria-label="Pinned project"
                            />
                          ) : null}
                          <span>{project.name}</span>
                          {Number.isInteger(project.latestVersionNumber) &&
                          project.latestVersionNumber > 0 ? (
                            <span className="shrink-0 rounded-full border border-primary/25 bg-accent/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-primary">
                              v{project.latestVersionNumber}
                            </span>
                          ) : null}
                        </Link>
                      ) : (
                        <p className="break-all font-medium text-foreground">
                          {project.name}
                        </p>
                      )}

                      {primaryLink && linkLabel ? (
                        <a
                          href={primaryLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-primary"
                        >
                          <span className="truncate">{linkLabel}</span>
                          {isWebsiteLink ? (
                            <ExternalLink
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <GitBranch
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </a>
                      ) : (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          No link yet
                        </p>
                      )}
                    </div>
                  </div>
                </td>

                <td className="whitespace-nowrap px-4 py-3.5 text-foreground">
                  {project.framework ? (
                    <span
                      title={project.framework}
                      className="inline-flex items-center gap-2 text-sm font-medium text-foreground"
                    >
                      <TechnologyIcon framework={project.framework} variant="inline" />
                      <span>{project.framework}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>

                <td className="px-4 py-3.5">
                  <HostingProviderBadges hostingProvider={project.hostingProvider} />
                </td>

                <td className="whitespace-nowrap px-4 py-3.5">
                  <ProjectLifecycleBadge status={project.lifecycleStatus} />
                </td>

                {hasRealDeploymentStatus ? (
                  <td className="whitespace-nowrap px-4 py-3.5">
                    {project.status && project.status !== 'unknown' ? (
                      <ProjectStatusBadge status={project.status} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                ) : null}

                <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground tabular-nums">
                  {exactDate ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          className="cursor-default rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {relativeDate}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top">{exactDate}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <span>{relativeDate}</span>
                  )}
                </td>

                <td className="px-5 py-3.5 text-right">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    {eligibility.canDeploy ? (
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                        className="h-8 gap-1.5 border-primary/30 bg-card px-3 text-primary hover:bg-accent hover:text-primary-hover"
                      >
                        <Link
                          to={`/projects/${encodeURIComponent(project.id)}/deploy`}
                        >
                          <Rocket className="size-3.5" aria-hidden="true" />
                          <span>Deploy</span>
                        </Link>
                      </Button>
                    ) : (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            tabIndex={0}
                            className="inline-flex rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled
                              className="h-8 px-3"
                            >
                              {eligibility.label}
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="top" align="end">
                          {eligibility.reason}
                        </TooltipContent>
                      </Tooltip>
                    )}

                    <ProjectActionsMenu
                      project={project}
                      onEditProject={onEditProject}
                      onTogglePin={onTogglePin}
                      isPinPending={pinningProjectId === project.id}
                      onRestoreProject={onRestoreProject}
                      onDeleteProject={onDeleteProject}
                    />
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

import { Link } from 'react-router-dom'
import { formatDistanceToNow, isValid, parseISO } from 'date-fns'
import {
  AlertCircle,
  ArrowRight,
  FolderKanban,
  Plus,
  RefreshCw,
  Rocket,
} from 'lucide-react'
import { HostingProviderBadges } from '@/components/projects/HostingProviderBadge'
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getProjectDeployEligibility } from '@/utils/projectFormat'

export { ProjectStatusBadge }

const formatUpdatedAt = (value) => {
  if (!value) return '—'
  const date = typeof value === 'string' ? parseISO(value) : new Date(value)
  if (!isValid(date)) return '—'
  return formatDistanceToNow(date, { addSuffix: true })
}

const DeployActionButton = ({ project }) => {
  const eligibility = getProjectDeployEligibility(project)

  if (eligibility.canDeploy) {
    return (
      <Button
        variant="outline"
        size="sm"
        asChild
        className="h-8 gap-1.5 border-violet-200 bg-white px-3 text-primary hover:bg-accent hover:text-primary-hover"
      >
        <Link to={`/projects/${encodeURIComponent(project.id)}/deploy`}>
          <Rocket className="size-3.5" aria-hidden="true" />
          <span>Deploy</span>
        </Link>
      </Button>
    )
  }

  return (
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
            className="h-8 gap-1.5 px-3"
          >
            <span>{eligibility.label}</span>
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" align="end">
        {eligibility.reason}
      </TooltipContent>
    </Tooltip>
  )
}

export const RecentProjects = ({
  projects = [],
  totalCount = null,
  loading = false,
  error = null,
  isUnavailable = false,
  onRetry,
}) => {
  const safeProjects = Array.isArray(projects) ? projects : []
  const hasRealStatus = safeProjects.some(
    (p) => p.status && p.status !== 'unknown'
  )

  return (
    <section
      aria-labelledby="recent-projects-heading"
      className="min-w-0 rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id="recent-projects-heading"
              className="text-base font-semibold text-foreground"
            >
              Recent projects
            </h3>
            {typeof totalCount === 'number' && totalCount > 0 ? (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                {totalCount} total
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Your latest projects ready to review or publish.
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          asChild
          className="h-8 gap-1 text-primary hover:bg-accent hover:text-primary-hover"
        >
          <Link to="/projects">
            <span>View All</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      {loading ? (
        <div role="status" aria-live="polite" className="space-y-3 p-5">
          <span className="sr-only">Loading recent projects</span>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex flex-wrap items-center gap-4 rounded-lg border border-border/60 p-3.5"
            >
              <div className="h-4 w-40 animate-pulse rounded bg-secondary" />
              <div className="h-4 w-24 animate-pulse rounded bg-secondary" />
              <div className="h-4 w-24 animate-pulse rounded bg-secondary" />
              <div className="ml-auto h-8 w-20 animate-pulse rounded-lg bg-secondary" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-5">
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-10 text-center"
          >
            <AlertCircle
              className="size-6 text-destructive"
              aria-hidden="true"
            />
            <p className="mt-2.5 text-sm font-medium text-foreground">
              Could not load projects
            </p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              {typeof error === 'string'
                ? error
                : 'Please check your connection and try again.'}
            </p>
            {onRetry ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="mt-4 gap-1.5"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : safeProjects.length === 0 ? (
        <div className="p-5">
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 px-4 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-accent text-primary">
              <FolderKanban className="size-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-medium text-foreground">
              {isUnavailable
                ? 'Projects are not loaded yet'
                : 'No projects yet'}
            </p>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
              Upload your first project ZIP to get started.
            </p>
            <Button
              size="sm"
              asChild
              className="mt-4 h-9 gap-1.5 bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
            >
              <Link to="/projects/new">
                <Plus className="size-3.5" aria-hidden="true" />
                <span>New Project</span>
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Desktop table */}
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
                  {hasRealStatus ? (
                    <th scope="col" className="px-4 py-3">
                      Status
                    </th>
                  ) : null}
                  <th scope="col" className="px-4 py-3">
                    Last updated
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {safeProjects.map((project, index) => {
                  const key = project.id ?? project.name ?? `project-${index}`

                  return (
                    <tr
                      key={key}
                      className="transition-colors hover:bg-background/70"
                    >
                      <td className="max-w-[260px] px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <TechnologyIcon
                            framework={project.framework}
                            variant="avatar"
                            className="size-9 rounded-lg"
                            iconClassName="size-4"
                          />
                          {project.id ? (
                            <Link
                              to={`/projects/${encodeURIComponent(project.id)}`}
                              className="block break-all font-medium text-foreground transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {project.name || 'Untitled project'}
                            </Link>
                          ) : (
                            <span className="block break-all font-medium text-foreground">
                              {project.name || 'Untitled project'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">
                        {project.framework ? (
                          <span
                            title={project.framework}
                            className="inline-flex items-center gap-1.5 text-foreground"
                          >
                            <TechnologyIcon framework={project.framework} variant="inline" />
                            <span>{project.framework}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <HostingProviderBadges hostingProvider={project.hostingProvider} />
                      </td>
                      {hasRealStatus ? (
                        <td className="px-4 py-3.5">
                          {project.status && project.status !== 'unknown' ? (
                            <ProjectStatusBadge status={project.status} />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      ) : null}
                      <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground tabular-nums">
                        {formatUpdatedAt(project.updatedAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <DeployActionButton project={project} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile & tablet stacked cards */}
          <ul className="divide-y divide-border xl:hidden">
            {safeProjects.map((project, index) => {
              const key = project.id ?? project.name ?? `project-mobile-${index}`

              return (
                <li key={key} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {project.id ? (
                        <Link
                          to={`/projects/${encodeURIComponent(project.id)}`}
                          className="block break-all text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {project.name || 'Untitled project'}
                        </Link>
                      ) : (
                        <p className="break-all text-sm font-medium text-foreground">
                          {project.name || 'Untitled project'}
                        </p>
                      )}
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {project.framework || '—'} ·{' '}
                        {project.hostingProvider || 'Not hosted yet'}
                      </p>
                    </div>
                    {project.status && project.status !== 'unknown' ? (
                      <ProjectStatusBadge status={project.status} />
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Updated {formatUpdatedAt(project.updatedAt)}
                    </span>
                    <DeployActionButton project={project} />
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

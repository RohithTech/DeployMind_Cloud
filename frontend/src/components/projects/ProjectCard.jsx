import { Link } from 'react-router-dom'
import { ExternalLink, GitBranch, Pin, Rocket } from 'lucide-react'
import { HostingProviderBadges } from '@/components/projects/HostingProviderBadge'
import { ProjectActionsMenu } from '@/components/projects/ProjectActionsMenu'
import { ProjectLifecycleBadge } from '@/components/projects/ProjectLifecycleBadge'
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { Button } from '@/components/ui/button'
import {
  formatDisplayHost,
  formatExactDateTime,
  formatRelativeDate,
  getProjectDeployEligibility,
} from '@/utils/projectFormat'

export const ProjectCardSkeleton = () => (
  <div className="space-y-3 rounded-xl border border-border bg-card p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="size-9 shrink-0 animate-pulse rounded-lg bg-secondary" />
        <div className="space-y-1.5">
          <div className="h-4 w-32 animate-pulse rounded bg-secondary" />
          <div className="h-3 w-40 animate-pulse rounded bg-secondary" />
        </div>
      </div>
      <div className="size-7 animate-pulse rounded-md bg-secondary" />
    </div>
    <div className="grid grid-cols-2 gap-3 pt-1">
      <div className="h-9 animate-pulse rounded bg-secondary" />
      <div className="h-9 animate-pulse rounded bg-secondary" />
    </div>
    <div className="h-9 w-full animate-pulse rounded-lg bg-secondary" />
  </div>
)

export const ProjectCard = ({
  project,
  onEditProject,
  onTogglePin,
  pinningProjectId = null,
  onRestoreProject,
  onDeleteProject,
}) => {
  const primaryLink = project.websiteUrl || project.githubUrl
  const isWebsiteLink = Boolean(project.websiteUrl)
  const linkLabel = primaryLink ? formatDisplayHost(primaryLink) : null
  const relativeDate = formatRelativeDate(project.updatedAt)
  const exactDate = formatExactDateTime(project.updatedAt)
  const eligibility = getProjectDeployEligibility(project)

  return (
    <article
      className={
        project.isPinned
          ? 'flex h-full flex-col justify-between space-y-3.5 rounded-xl border border-primary/35 bg-card p-4 shadow-sm transition-colors hover:border-primary/55'
          : 'flex h-full flex-col justify-between space-y-3.5 rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-border/90'
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <TechnologyIcon framework={project.framework} variant="avatar" />

            <div className="min-w-0">
              <h3 className="break-all text-sm font-medium leading-snug text-foreground">
                {project.id ? (
                  <Link
                    to={`/projects/${encodeURIComponent(project.id)}`}
                    className="inline-flex items-center gap-1.5 transition-colors hover:text-primary focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  project.name
                )}
              </h3>
              {primaryLink && linkLabel ? (
                <a
                  href={primaryLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-primary"
                >
                  <span className="break-all">{linkLabel}</span>
                  {isWebsiteLink ? (
                    <ExternalLink
                      className="size-3 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <GitBranch className="size-3 shrink-0" aria-hidden="true" />
                  )}
                </a>
              ) : (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  No link yet
                </p>
              )}
            </div>
          </div>

          <ProjectActionsMenu
            project={project}
            onEditProject={onEditProject}
            onTogglePin={onTogglePin}
            isPinPending={pinningProjectId === project.id}
            onRestoreProject={onRestoreProject}
            onDeleteProject={onDeleteProject}
          />
        </div>

        {project.description ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {project.description}
          </p>
        ) : null}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-border/70 pt-3 text-xs">
          <div>
            <dt className="text-muted-foreground">Technology</dt>
            <dd className="mt-1 inline-flex items-center gap-1.5 break-words font-medium text-foreground">
              {project.framework ? (
                <>
                  <TechnologyIcon framework={project.framework} variant="inline" />
                  <span>{project.framework}</span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">Hosting</dt>
            <dd className="mt-1">
              <HostingProviderBadges hostingProvider={project.hostingProvider} />
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">Project status</dt>
            <dd className="mt-1">
              <ProjectLifecycleBadge status={project.lifecycleStatus} />
            </dd>
          </div>

          <div>
            <dt className="text-muted-foreground">Last updated</dt>
            <dd
              className="mt-0.5 break-words font-medium text-foreground tabular-nums"
              title={exactDate || undefined}
            >
              {relativeDate}
            </dd>
          </div>

          {project.status && project.status !== 'unknown' ? (
            <div className="col-span-2">
              <dt className="text-muted-foreground">Deployment</dt>
              <dd className="mt-1">
                <ProjectStatusBadge status={project.status} />
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      {/* Prominent touch-friendly primary actions */}
      <div className="flex items-center gap-2 pt-1">
        {eligibility.canDeploy ? (
          <Button
            variant="outline"
            size="lg"
            asChild
            className="h-9 flex-1 justify-center gap-1.5 border-primary/30 bg-card text-primary hover:bg-accent hover:text-primary-hover"
          >
            <Link to={`/projects/${encodeURIComponent(project.id)}/deploy`}>
              <Rocket className="size-3.5" aria-hidden="true" />
              <span>Deploy</span>
            </Link>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled
            title={eligibility.reason || undefined}
            className="h-9 flex-1 justify-center"
          >
            {eligibility.label}
          </Button>
        )}

        {project.websiteUrl ? (
          <Button
            variant="outline"
            size="icon"
            asChild
            aria-label={`Open live website for ${project.name}`}
            title="Open live website"
            className="size-9 shrink-0"
          >
            <a
              href={project.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </Button>
        ) : null}
      </div>
    </article>
  )
}

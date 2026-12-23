import { ArrowRight, ExternalLink, FolderKanban, GitBranch } from 'lucide-react'
import { ProjectLifecycleBadge } from '@/components/projects/ProjectLifecycleBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { CommandItem } from '@/components/ui/command'
import { getProjectDeployEligibility } from '@/utils/projectFormat'

export const SearchProjectItem = ({ project, onSelect }) => {
  const eligibility = getProjectDeployEligibility(project)

  const targetPath = project.id
    ? `/projects/${encodeURIComponent(project.id)}`
    : `/projects?search=${encodeURIComponent(project.name || '')}`

  const actionHint = project.id
    ? 'View project details'
    : `${eligibility.label} — view in Projects`

  return (
    <CommandItem
      value={`project-${project.id || project.name}`}
      onSelect={() => onSelect(targetPath)}
      className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors data-selected:bg-accent data-selected:text-foreground"
    >
      <TechnologyIcon
        framework={project.framework}
        variant="avatar"
        className="size-9 rounded-lg"
        iconClassName="size-4"
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span
            className="break-all text-sm font-medium text-foreground"
          >
            {project.name}
          </span>
          {project.lifecycleStatus ? (
            <ProjectLifecycleBadge
              status={project.lifecycleStatus}
              className="hidden h-5 px-2 text-[10px] sm:inline-flex"
            />
          ) : null}
        </div>

        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="truncate">{project.framework || 'Unknown tech'}</span>
          {project.hostingProvider ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{project.hostingProvider}</span>
            </>
          ) : null}
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span className="hidden text-primary/90 sm:inline">{actionHint}</span>
        </div>
      </div>

      <div className="shrink-0 text-muted-foreground">
        {eligibility.canDeploy ? (
          <ArrowRight className="size-4" aria-hidden="true" />
        ) : project.hostingProvider ? (
          <ExternalLink className="size-3.5" aria-hidden="true" />
        ) : project.githubUrl ? (
          <GitBranch className="size-3.5" aria-hidden="true" />
        ) : (
          <FolderKanban className="size-3.5" aria-hidden="true" />
        )}
      </div>
    </CommandItem>
  )
}

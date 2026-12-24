import { Link } from 'react-router-dom'
import {
  ArchiveRestore,
  ExternalLink,
  Eye,
  GitBranch,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export const ProjectActionsMenu = ({
  project,
  onEditProject,
  onUploadVersion,
  onTogglePin,
  isPinPending = false,
  onRestoreProject,
  onDeleteProject,
  showViewProject = true,
}) => {
  const hasProjectId = Boolean(project?.id)
  const lifecycleStatus =
    typeof project?.lifecycleStatus === 'string'
      ? project.lifecycleStatus.toLowerCase()
      : ''
  const isArchived = lifecycleStatus === 'archived'
  const isPinned = Boolean(project?.isPinned)

  const canView = showViewProject && hasProjectId
  const hasGitHubUrl = Boolean(project?.githubUrl)
  const hasWebsiteUrl = Boolean(project?.websiteUrl)
  const canEdit =
    !isArchived && hasProjectId && typeof onEditProject === 'function'
  const cleanupStatus = project?.deletion?.cleanupStatus || null
  const isCleanupBlocking =
    cleanupStatus === 'processing' ||
    cleanupStatus === 'partially_completed' ||
    cleanupStatus === 'failed' ||
    cleanupStatus === 'uncertain'
  const isUploadEligibleStatus = lifecycleStatus === 'active'
  const isSourceUpdateBlocking = Boolean(
    project?.sourceUpdate?.isBusy || project?.sourceUpdate?.requiresRecovery
  )
  const canShowUploadVersion =
    hasProjectId &&
    !isArchived &&
    !isCleanupBlocking &&
    !isSourceUpdateBlocking &&
    isUploadEligibleStatus &&
    (typeof onUploadVersion === 'function' || Boolean(project?.githubUrl))
  const canTogglePin =
    !isArchived && hasProjectId && typeof onTogglePin === 'function'
  const canRestore =
    isArchived && hasProjectId && typeof onRestoreProject === 'function'
  const canDelete = hasProjectId && typeof onDeleteProject === 'function'
  const hasAnyAction =
    canView ||
    canEdit ||
    canShowUploadVersion ||
    canTogglePin ||
    canRestore ||
    hasGitHubUrl ||
    hasWebsiteUrl ||
    canDelete
  const label = project?.name
    ? `More actions for ${project.name}`
    : 'More project actions'

  if (!hasAnyAction) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled
        aria-label="No actions available"
        className="size-11 text-muted-foreground sm:size-8"
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className="size-11 text-muted-foreground hover:bg-secondary hover:text-foreground sm:size-8"
        >
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56">
        {canView ? (
          <DropdownMenuItem asChild>
            <Link
              to={`/projects/${encodeURIComponent(project.id)}`}
              className="min-h-11 cursor-pointer sm:min-h-8"
            >
              <Eye className="size-4" aria-hidden="true" />
              <span>View Project</span>
            </Link>
          </DropdownMenuItem>
        ) : null}

        {canEdit ? (
          <DropdownMenuItem
            onSelect={() => onEditProject(project)}
            className="min-h-11 cursor-pointer sm:min-h-8"
          >
            <Pencil className="size-4" aria-hidden="true" />
            <span>Edit Project</span>
          </DropdownMenuItem>
        ) : null}

        {canShowUploadVersion ? (
          typeof onUploadVersion === 'function' ? (
            <DropdownMenuItem
              onSelect={() => onUploadVersion(project)}
              className="min-h-11 cursor-pointer sm:min-h-8"
            >
              <UploadCloud className="size-4" aria-hidden="true" />
              <span>Upload New Version</span>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem asChild>
              <Link
                to={`/projects/${encodeURIComponent(project.id)}?action=upload-version`}
                className="min-h-11 cursor-pointer sm:min-h-8"
              >
                <UploadCloud className="size-4" aria-hidden="true" />
                <span>Upload New Version</span>
              </Link>
            </DropdownMenuItem>
          )
        ) : null}

        {canTogglePin ? (
          <DropdownMenuItem
            disabled={isPinPending}
            onSelect={() => onTogglePin(project)}
            className="min-h-11 cursor-pointer sm:min-h-8"
          >
            {isPinned ? (
              <PinOff className="size-4" aria-hidden="true" />
            ) : (
              <Pin className="size-4" aria-hidden="true" />
            )}
            <span>{isPinned ? 'Unpin Project' : 'Pin Project'}</span>
          </DropdownMenuItem>
        ) : null}

        {canRestore ? (
          <DropdownMenuItem
            onSelect={() => onRestoreProject(project)}
            className="min-h-11 cursor-pointer sm:min-h-8"
          >
            <ArchiveRestore className="size-4" aria-hidden="true" />
            <span>Restore Project</span>
          </DropdownMenuItem>
        ) : null}

        {hasGitHubUrl ? (
          <DropdownMenuItem asChild>
            <a
              href={project.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-11 cursor-pointer sm:min-h-8"
            >
              <GitBranch className="size-4" aria-hidden="true" />
              <span>Open GitHub Repository</span>
            </a>
          </DropdownMenuItem>
        ) : null}

        {hasWebsiteUrl ? (
          <DropdownMenuItem asChild>
            <a
              href={project.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-11 cursor-pointer sm:min-h-8"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              <span>Visit Website</span>
            </a>
          </DropdownMenuItem>
        ) : null}

        {canDelete &&
        (canView || canEdit || canShowUploadVersion || canTogglePin || canRestore || hasGitHubUrl || hasWebsiteUrl) ? (
          <DropdownMenuSeparator />
        ) : null}

        {canDelete ? (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => onDeleteProject(project)}
            className="min-h-11 cursor-pointer sm:min-h-8"
          >
            <Trash2 className="size-4" aria-hidden="true" />
            <span>Delete Project</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

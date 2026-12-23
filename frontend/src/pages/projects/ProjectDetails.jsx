import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import {
  AlertCircle,
  AlertTriangle,
  ArchiveRestore,
  ArrowLeft,
  Clock,
  ExternalLink,
  Pin,
  PinOff,
  RefreshCw,
  Rocket,
  ShieldAlert,
} from 'lucide-react'
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog'
import { EditProjectDialog } from '@/components/projects/EditProjectDialog'
import { ProjectActionsMenu } from '@/components/projects/ProjectActionsMenu'
import { ProjectLifecycleBadge } from '@/components/projects/ProjectLifecycleBadge'
import { RestoreProjectDialog } from '@/components/projects/RestoreProjectDialog'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { ProjectBuildConfigSection } from '@/components/projects/details/ProjectBuildConfigSection'
import { ProjectHostingSection } from '@/components/projects/details/ProjectHostingSection'
import { ProjectOverviewCards } from '@/components/projects/details/ProjectOverviewCards'
import { ProjectRepositorySection } from '@/components/projects/details/ProjectRepositorySection'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useProject } from '@/hooks/useProject'
import {
  mapProjectForDashboard,
  pinProject,
  unpinProject,
} from '@/services/project.service'
import {
  formatExactDateTime,
  formatRelativeDate,
  getProjectDeployEligibility,
  getSafeHttpUrl,
} from '@/utils/projectFormat'

const ProjectDetailsSkeleton = () => (
  <div
    role="status"
    aria-live="polite"
    className="mx-auto w-full max-w-[1440px] space-y-5"
  >
    <span className="sr-only">Loading project details</span>
    <div className="h-32 animate-pulse rounded-xl bg-secondary" />
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <div className="h-64 animate-pulse rounded-xl bg-secondary" />
        <div className="h-16 animate-pulse rounded-xl bg-secondary" />
      </div>
      <div className="space-y-5 lg:col-span-5">
        <div className="h-52 animate-pulse rounded-xl bg-secondary" />
        <div className="h-44 animate-pulse rounded-xl bg-secondary" />
      </div>
    </div>
  </div>
)

export const ProjectDetails = () => {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const outletContext = useOutletContext()
  const setDynamicBreadcrumb = outletContext?.setDynamicBreadcrumb
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const prefersReducedMotion = useReducedMotion()

  const [editOpen, setEditOpen] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [isPinPending, setIsPinPending] = useState(false)
  const pinLockRef = useRef(false)

  const userId = user?.id ?? null

  const {
    data: project,
    isLoading,
    isError,
    error,
    refetch,
  } = useProject(id)

  // Publish dynamic breadcrumb: Projects / Project Name
  useEffect(() => {
    if (!setDynamicBreadcrumb) return undefined

    setDynamicBreadcrumb({
      pathname: location.pathname,
      title: project?.name || 'Project Details',
      backTo: '/projects',
      breadcrumbs: [
        { label: 'Projects', to: '/projects' },
        { label: project?.name || 'Project Details' },
      ],
    })

    return () => {
      setDynamicBreadcrumb((current) =>
        current?.pathname === location.pathname ? null : current
      )
    }
  }, [location.pathname, project?.name, setDynamicBreadcrumb])

  const handleProjectUpdated = useCallback(
    async (updatedProject) => {
      if (updatedProject?.id) {
        queryClient.setQueryData(
          ['projects', userId, 'detail', String(updatedProject.id)],
          updatedProject
        )
      }
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
    },
    [queryClient, userId]
  )

  const handleTogglePin = useCallback(async () => {
    if (!project?.id || pinLockRef.current) return
    pinLockRef.current = true
    setIsPinPending(true)
    const currentlyPinned = Boolean(project.isPinned)

    try {
      const updated = currentlyPinned
        ? await unpinProject(project.id)
        : await pinProject(project.id)
      queryClient.setQueryData(
        ['projects', userId, 'detail', String(updated.id)],
        updated
      )
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      toast.dismiss()
      toast.success(currentlyPinned ? 'Project unpinned' : 'Project pinned')
    } catch (err) {
      if (err?.canceled) return
      toast.dismiss()
      toast.error(
        currentlyPinned ? 'Could not unpin project' : 'Could not pin project',
        { description: err?.message || 'Please try again.' }
      )
    } finally {
      pinLockRef.current = false
      setIsPinPending(false)
    }
  }, [project, queryClient, userId])

  const handleProjectDeleted = useCallback(
    async (deleteResult) => {
      const deletedId = deleteResult?.projectId
        ? String(deleteResult.projectId)
        : id
          ? String(id)
          : null

      if (deletedId) {
        await queryClient.cancelQueries({
          queryKey: ['deployments', userId, deletedId],
        })
        await queryClient.cancelQueries({
          queryKey: ['deployment-logs', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['deployments', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['deployment-logs', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['projects', userId, 'detail', deletedId],
        })
      }

      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      navigate('/projects', { replace: true })
    },
    [queryClient, userId, id, navigate]
  )

  const handlePartialCleanup = useCallback(
    async (cleanupResult) => {
      const targetId = cleanupResult?.projectId
        ? String(cleanupResult.projectId)
        : id
          ? String(id)
          : null
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      if (targetId) {
        await queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', targetId],
        })
        queryClient.removeQueries({
          queryKey: ['deployments', userId, targetId],
        })
        queryClient.removeQueries({
          queryKey: ['deployment-logs', userId, targetId],
        })
      }
    },
    [queryClient, userId, id]
  )

  const handleUncertainOutcome = useCallback(
    async (projectId) => {
      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      if (projectId) {
        await queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', String(projectId)],
        })
      }
    },
    [queryClient, userId]
  )

  if (isLoading) {
    return <ProjectDetailsSkeleton />
  }

  if (isError || !project) {
    const status = error?.status
    const isNotFound = status === 404 || status === 400
    const isAccessDenied = status === 403 || status === 401
    const canRetry = !isNotFound && !isAccessDenied

    const heading = isNotFound
      ? 'Project not found'
      : isAccessDenied
        ? 'Access denied'
        : 'Unable to load project'

    const description = isNotFound
      ? 'This project may have been removed or the link is no longer valid.'
      : isAccessDenied
        ? error?.message || 'You do not have permission to view this project.'
        : error?.message || 'Please check your connection and try again.'

    return (
      <div className="mx-auto w-full max-w-[1440px]">
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-card p-6 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-10"
        >
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-50 text-destructive">
            {isAccessDenied ? (
              <ShieldAlert className="size-6" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-6" aria-hidden="true" />
            )}
          </div>
          <h1 className="mt-4 text-lg font-semibold text-foreground">
            {heading}
          </h1>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            {description}
          </p>
          <div className="mt-6 flex flex-col-reverse justify-center gap-2.5 sm:flex-row">
            <Button asChild variant="outline" className="min-h-10 gap-1.5 bg-white">
              <Link to="/projects">
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Back to Projects</span>
              </Link>
            </Button>
            {canRetry ? (
              <Button
                type="button"
                onClick={() => refetch()}
                className="min-h-10 gap-1.5"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  const mappedProject = mapProjectForDashboard(project)
  const eligibility = getProjectDeployEligibility(mappedProject)
  const websiteUrl =
    getSafeHttpUrl(project.providers?.render?.liveUrl) ||
    getSafeHttpUrl(project.providers?.cloudflare?.liveUrl)
  const updatedRelative = formatRelativeDate(project.updatedAt)
  const updatedExact = formatExactDateTime(project.updatedAt)

  const isArchived = project.status === 'archived'
  const cleanupStatus = project.deletion?.cleanupStatus || null
  const isDeletionProcessing = cleanupStatus === 'processing'
  const hasIncompleteCleanup =
    cleanupStatus === 'partially_completed' ||
    cleanupStatus === 'failed' ||
    cleanupStatus === 'uncertain'

  const canDeployWebsite = eligibility.canDeploy && !isDeletionProcessing && !isArchived

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="mx-auto w-full max-w-[1440px] space-y-5"
    >
      {/* Back link */}
      <div>
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
        >
          <Link to="/projects">
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to Projects</span>
          </Link>
        </Button>
      </div>

      {/* Legacy archived project recovery banner (read-only compatibility) */}
      {isArchived ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <ArchiveRestore className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              This project was archived earlier. Restore it to edit, pin, or
              publish again.
            </p>
          </div>
          {!isDeletionProcessing && !hasIncompleteCleanup ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRestoreOpen(true)}
              className="min-h-9 shrink-0 gap-1.5 border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
            >
              <ArchiveRestore className="size-4" aria-hidden="true" />
              <span>Restore Project</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {isDeletionProcessing ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            Deletion cleanup is currently in progress for this project. Editing
            and deployment actions are temporarily disabled until it finishes.
          </p>
        </div>
      ) : hasIncompleteCleanup ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium">Resource cleanup is incomplete</p>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                {project.deletion?.lastCleanupError ||
                  'One or more external resources still need cleanup or confirmation.'}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDeleteOpen(true)}
            className="min-h-9 shrink-0 border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
          >
            Review cleanup
          </Button>
        </div>
      ) : null}

      {/* Project Header */}
      <header className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <TechnologyIcon
              framework={project.detectedFramework}
              variant="avatar"
              className="size-12 rounded-xl"
              iconClassName="size-6"
            />

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {project.isPinned ? (
                  <Pin
                    className="size-4 shrink-0 text-primary"
                    aria-label="Pinned project"
                  />
                ) : null}
                <h1 className="break-all text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                  {project.name}
                </h1>
                <ProjectLifecycleBadge status={project.status} />
              </div>

              {project.description ? (
                <p className="mt-1.5 max-w-2xl break-words text-sm leading-relaxed text-muted-foreground">
                  {project.description}
                </p>
              ) : null}

              <p
                title={updatedExact || undefined}
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
              >
                <Clock className="size-3.5" aria-hidden="true" />
                <span>Updated {updatedRelative}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            {canDeployWebsite ? (
              <Button asChild className="min-h-10 gap-1.5 px-4 sm:min-h-9">
                <Link to={`/projects/${encodeURIComponent(project.id)}/deploy`}>
                  <Rocket className="size-4" aria-hidden="true" />
                  <span>Deploy Website</span>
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
                      disabled
                      className="min-h-10 gap-1.5 px-4 sm:min-h-9"
                    >
                      <Rocket className="size-4" aria-hidden="true" />
                      <span>
                        {isDeletionProcessing ? 'Cleanup in progress' : eligibility.label}
                      </span>
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="end">
                  {isDeletionProcessing
                    ? 'Cannot deploy while deletion cleanup is running.'
                    : eligibility.reason}
                </TooltipContent>
              </Tooltip>
            )}

            {websiteUrl ? (
              <Button
                asChild
                variant="outline"
                className="min-h-10 gap-1.5 bg-white sm:min-h-9"
              >
                <a href={websiteUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-4" aria-hidden="true" />
                  <span>Visit Website</span>
                </a>
              </Button>
            ) : null}

            {!isArchived && !isDeletionProcessing ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={isPinPending}
                    onClick={handleTogglePin}
                    aria-label={project.isPinned ? 'Unpin project' : 'Pin project'}
                    className="size-10 bg-white sm:size-9"
                  >
                    {project.isPinned ? (
                      <PinOff className="size-4 text-primary" aria-hidden="true" />
                    ) : (
                      <Pin className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {project.isPinned ? 'Unpin project' : 'Pin project'}
                </TooltipContent>
              </Tooltip>
            ) : null}

            <ProjectActionsMenu
              project={mappedProject}
              showViewProject={false}
              onEditProject={
                isDeletionProcessing || isArchived ? undefined : () => setEditOpen(true)
              }
              onTogglePin={
                isDeletionProcessing || isArchived ? undefined : handleTogglePin
              }
              isPinPending={isPinPending}
              onRestoreProject={
                isDeletionProcessing || !isArchived ? undefined : () => setRestoreOpen(true)
              }
              onDeleteProject={isDeletionProcessing ? undefined : () => setDeleteOpen(true)}
            />
          </div>
        </div>
      </header>

      {/* Main Responsive Two-Column Content */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-7">
          <ProjectOverviewCards project={project} />
          <ProjectBuildConfigSection project={project} />
        </div>

        <div className="min-w-0 space-y-5 lg:col-span-5">
          <ProjectHostingSection project={project} canDeploy={canDeployWebsite} />
          <ProjectRepositorySection project={project} />
        </div>
      </div>

      <EditProjectDialog
        project={project}
        open={editOpen}
        onOpenChange={setEditOpen}
        onUpdated={handleProjectUpdated}
      />

      <RestoreProjectDialog
        project={mappedProject}
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        onRestored={handleProjectUpdated}
      />

      <DeleteProjectDialog
        project={mappedProject}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={handleProjectDeleted}
        onPartialCleanup={handlePartialCleanup}
        onUncertainOutcome={handleUncertainOutcome}
      />
    </motion.div>
  )
}

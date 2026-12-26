import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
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
  UploadCloud,
} from 'lucide-react'
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog'
import { EditProjectDialog } from '@/components/projects/EditProjectDialog'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { ProjectActionsMenu } from '@/components/projects/ProjectActionsMenu'
import { ProjectLifecycleBadge } from '@/components/projects/ProjectLifecycleBadge'
import { RestoreProjectDialog } from '@/components/projects/RestoreProjectDialog'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { PublishUpdateDialog } from '@/components/projects/deploy/PublishUpdateDialog'
import { AutoDeploySettingsCard } from '@/components/projects/details/AutoDeploySettingsCard'
import { ProjectBuildConfigSection } from '@/components/projects/details/ProjectBuildConfigSection'
import { ProjectDeploymentsTab } from '@/components/projects/details/ProjectDeploymentsTab'
import { ProjectHostingSection } from '@/components/projects/details/ProjectHostingSection'
import { ProjectOverviewCards } from '@/components/projects/details/ProjectOverviewCards'
import { ProjectRepositorySection } from '@/components/projects/details/ProjectRepositorySection'
import { UploadVersionDialog } from '@/components/projects/versions/UploadVersionDialog'
import { VersionHistory } from '@/components/projects/versions/VersionHistory'
import { VersionRecoveryBanner } from '@/components/projects/versions/VersionRecoveryBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useProject } from '@/hooks/useProject'
import { useNotificationStore } from '@/store/notificationStore'
import {
  mapProjectForDashboard,
  pinProject,
  reconcileProjectVersion,
  retryProjectSourceUpload,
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
  const [searchParams, setSearchParams] = useSearchParams()
  const outletContext = useOutletContext()
  const setDynamicBreadcrumb = outletContext?.setDynamicBreadcrumb
  const queryClient = useQueryClient()
  const { user, isAuthenticated } = useAuth()
  const prefersReducedMotion = useReducedMotion()

  const [editOpen, setEditOpen] = useState(false)
  const [uploadVersionOpen, setUploadVersionOpen] = useState(false)
  const [publishUpdateProvider, setPublishUpdateProvider] = useState(null)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [isPinPending, setIsPinPending] = useState(false)
  const [isRetrySourceUploadPending, setIsRetrySourceUploadPending] =
    useState(false)
  const [isReconcilingVersion, setIsReconcilingVersion] = useState(false)
  const [isCheckingUpdateStatus, setIsCheckingUpdateStatus] = useState(false)
  const pinLockRef = useRef(false)
  const reconcileLockRef = useRef(false)
  const pollAttemptsRef = useRef(0)

  const userId = user?.id ?? null

  const {
    data: project,
    isLoading,
    isError,
    error,
    refetch,
  } = useProject(id)

  // Bounded polling while backend reports active sourceUpdate processing
  useEffect(() => {
    const isBusy = Boolean(project?.sourceUpdate?.isBusy)
    if (!isBusy || !isAuthenticated || !id || isError) {
      pollAttemptsRef.current = 0
      return undefined
    }

    const MAX_POLL_ATTEMPTS = 15
    if (pollAttemptsRef.current >= MAX_POLL_ATTEMPTS) {
      return undefined
    }

    const timer = window.setTimeout(() => {
      pollAttemptsRef.current += 1
      refetch()
    }, 4000)

    return () => window.clearTimeout(timer)
  }, [project?.sourceUpdate?.isBusy, project?.updatedAt, isAuthenticated, id, isError, refetch])

  const handleCheckUpdateStatus = useCallback(async () => {
    if (isCheckingUpdateStatus) return
    setIsCheckingUpdateStatus(true)
    try {
      await refetch()
    } finally {
      setIsCheckingUpdateStatus(false)
    }
  }, [isCheckingUpdateStatus, refetch])

  const handleCompleteVersionSave = useCallback(async () => {
    if (!id || reconcileLockRef.current) return
    reconcileLockRef.current = true
    setIsReconcilingVersion(true)

    try {
      const outcome = await reconcileProjectVersion(String(id))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects', userId] }),
        queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', String(id)],
        }),
        queryClient.invalidateQueries({
          queryKey: ['project-versions', userId, String(id)],
        }),
        ...(Number.isInteger(outcome.versionNumber) && outcome.versionNumber > 0
          ? [
              queryClient.invalidateQueries({
                queryKey: [
                  'project-version',
                  userId,
                  String(id),
                  outcome.versionNumber,
                ],
              }),
            ]
          : []),
      ])

      if (outcome.reconciled) {
        toast.dismiss()
        toast.success('Your project version has been saved successfully.')
        if (userId && id) {
          useNotificationStore.getState().addNotification({
            userId,
            type: 'version_recovered',
            severity: 'success',
            title: outcome.versionNumber
              ? `Version ${outcome.versionNumber} saved`
              : 'Version update completed',
            message: 'Your pending version update has been saved successfully.',
            projectId: id,
            versionNumber: outcome.versionNumber || undefined,
            target: `/projects/${encodeURIComponent(String(id))}`,
            dedupeKey: `version:${id}:${outcome.versionNumber || 'latest'}:recovered`,
          })
        }
      } else if (outcome.released) {
        toast.dismiss()
        toast.info(
          outcome.message ||
            'No new commit was applied on GitHub. Your project is ready to update again.'
        )
      } else {
        toast.dismiss()
        toast.info(
          outcome.message || 'No pending version save was found for this project.'
        )
      }
      await refetch()
    } catch (err) {
      if (err?.canceled) return
      toast.dismiss()
      toast.error('Could not complete version save', {
        description: err?.message || 'Please check the update status and try again.',
      })
      await refetch()
    } finally {
      reconcileLockRef.current = false
      setIsReconcilingVersion(false)
    }
  }, [id, queryClient, userId, refetch])

  // Open Upload New Version dialog when linked via ?action=upload-version
  useEffect(() => {
    if (searchParams.get('action') !== 'upload-version' || !project) return
    const sourceUpdateBlocked = Boolean(
      project.sourceUpdate?.isBusy || project.sourceUpdate?.requiresRecovery
    )
    const eligibleForUpload =
      project.status === 'active' &&
      !sourceUpdateBlocked &&
      Boolean(
        project.github?.repositoryId &&
          project.github?.name &&
          project.github?.lastCommitSha
      ) &&
      !['processing', 'partially_completed', 'failed', 'uncertain'].includes(
        project.deletion?.cleanupStatus || ''
      )
    if (eligibleForUpload) {
      setUploadVersionOpen(true)
    }
    const next = new URLSearchParams(searchParams)
    next.delete('action')
    setSearchParams(next, { replace: true })
  }, [project, searchParams, setSearchParams])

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
        await Promise.all([
          queryClient.cancelQueries({
            queryKey: ['deployments', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['deployment-logs', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['project-versions', userId, deletedId],
          }),
          queryClient.cancelQueries({
            queryKey: ['project-version', userId, deletedId],
          }),
        ])
        queryClient.removeQueries({
          queryKey: ['deployments', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['deployment-logs', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['project-versions', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['project-version', userId, deletedId],
        })
        queryClient.removeQueries({
          queryKey: ['projects', userId, 'detail', deletedId],
        })
        useNotificationStore.getState().neutralizeProjectLinks(deletedId)
      }

      await queryClient.invalidateQueries({
        queryKey: ['projects', userId],
      })
      if (userId && deletedId) {
        useNotificationStore.getState().addNotification({
          userId,
          type: 'project_deleted',
          severity: 'info',
          title: 'Project removed',
          message: `${project?.name || 'Your project'} has been removed from your workspace.`,
          target: '/projects',
          dedupeKey: `project:${deletedId}:deleted`,
        })
      }
      navigate('/projects', { replace: true })
    },
    [queryClient, userId, id, navigate]
  )

  const handleRetrySourceUpload = useCallback(async () => {
    if (!id || isRetrySourceUploadPending) return
    setIsRetrySourceUploadPending(true)
    try {
      const result = await retryProjectSourceUpload(id)
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ['projects', userId] }),
      ])
      toast.success(
        result.projectName
          ? `Source upload completed for ${result.projectName}.`
          : 'Source upload completed.'
      )
    } catch (error) {
      toast.error(
        error?.code === 'SOURCE_UPLOAD_STAGING_EXPIRED'
          ? 'Temporary project files have expired. Upload the original ZIP again.'
          : error?.message || 'Unable to retry source upload.'
      )
      await refetch()
    } finally {
      setIsRetrySourceUploadPending(false)
    }
  }, [id, isRetrySourceUploadPending, queryClient, refetch, userId])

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
      if (userId && targetId) {
        useNotificationStore.getState().addNotification({
          userId,
          type: 'project_cleanup_attention',
          severity: 'warning',
          title: 'Cleanup needs attention',
          message: `Some resources for ${project?.name || 'your project'} could not be removed.`,
          projectId: targetId,
          target: `/projects/${encodeURIComponent(targetId)}`,
          dedupeKey: `project:${targetId}:cleanup_attention`,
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

  const latestVersionNumber = Number.isInteger(project.latestVersionNumber)
    ? project.latestVersionNumber
    : 0
  const hasCompleteGitHub = Boolean(
    project.github?.repositoryId &&
      project.github?.name &&
      project.github?.lastCommitSha
  )
  const sourceUpdate = project.sourceUpdate || null
  const isSourceUpdateBlocking = Boolean(
    sourceUpdate?.isBusy || sourceUpdate?.requiresRecovery
  )
  const canUploadVersion =
    project.status === 'active' &&
    hasCompleteGitHub &&
    !isDeletionProcessing &&
    !hasIncompleteCleanup &&
    !isSourceUpdateBlocking
  const canDeployWebsite =
    eligibility.canDeploy &&
    !isDeletionProcessing &&
    !isArchived &&
    !isSourceUpdateBlocking

  const connectedProviders = [
    project.providers?.render?.serviceId
      ? {
          id: 'render',
          label: 'Render',
          url: getSafeHttpUrl(project.providers.render.liveUrl),
        }
      : null,
    project.providers?.cloudflare?.projectName
      ? {
          id: 'cloudflare',
          label: 'Cloudflare Pages',
          url: getSafeHttpUrl(project.providers.cloudflare.liveUrl),
        }
      : null,
  ].filter(Boolean)
  const hasExistingHosting = connectedProviders.length > 0

  const handleOpenPublishUpdate = () => {
    if (connectedProviders.length === 1) {
      setPublishUpdateProvider(connectedProviders[0].id)
      return
    }
    if (connectedProviders.length > 1) {
      navigate(`/projects/${encodeURIComponent(project.id)}/deploy`)
    }
  }

  const handleConfirmPublishUpdate = (providerKey) => {
    navigate(`/projects/${encodeURIComponent(project.id)}/deploy`, {
      state: {
        mode: 'publish_update',
        provider: providerKey,
        expectedVersionNumber: latestVersionNumber,
      },
    })
  }

  const handleScrollToHistory = () => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'versions')
    setSearchParams(next, { replace: true })
  }

  const ALLOWED_TABS = ['overview', 'deployments', 'versions', 'configuration', 'settings']
  const rawTab = (searchParams.get('tab') || '').trim().toLowerCase()
  const activeTab = ALLOWED_TABS.includes(rawTab) ? rawTab : 'overview'
  const setActiveTab = (tabId) => {
    const next = new URLSearchParams(searchParams)
    if (tabId === 'overview') {
      next.delete('tab')
    } else {
      next.set('tab', tabId)
    }
    setSearchParams(next, { replace: true })
  }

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

      <VersionRecoveryBanner
        sourceUpdate={sourceUpdate}
        isReconciling={isReconcilingVersion}
        isCheckingStatus={isCheckingUpdateStatus}
        onCompleteSave={handleCompleteVersionSave}
        onCheckStatus={handleCheckUpdateStatus}
      />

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
                {latestVersionNumber > 0 ? (
                  <Badge
                    variant="outline"
                    className="h-5 rounded-full border-primary/25 bg-accent/60 px-2 font-mono text-[11px] font-semibold text-primary"
                  >
                    v{latestVersionNumber}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="h-5 rounded-full border-border bg-background px-2 text-[11px] font-medium text-muted-foreground"
                  >
                    Legacy
                  </Badge>
                )}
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
            {(project.status === 'upload_failed' ||
              project.status === 'repo_created') &&
            !isArchived &&
            !isDeletionProcessing ? (
              <Button
                type="button"
                variant="outline"
                disabled={isRetrySourceUploadPending}
                onClick={handleRetrySourceUpload}
                className="min-h-10 gap-1.5 bg-white px-3.5 sm:min-h-9"
              >
                <RefreshCw
                  className={
                    isRetrySourceUploadPending
                      ? 'size-4 animate-spin'
                      : 'size-4'
                  }
                  aria-hidden="true"
                />
                <span>
                  {isRetrySourceUploadPending
                    ? 'Retrying source upload...'
                    : 'Retry Source Upload'}
                </span>
              </Button>
            ) : null}

            {canUploadVersion ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setUploadVersionOpen(true)}
                className="min-h-10 gap-1.5 bg-white px-3.5 sm:min-h-9"
              >
                <UploadCloud className="size-4" aria-hidden="true" />
                <span>Upload New Version</span>
              </Button>
            ) : null}

            {canDeployWebsite ? (
              connectedProviders.length === 1 ? (
                <Button
                  type="button"
                  onClick={() => setPublishUpdateProvider(connectedProviders[0].id)}
                  className="min-h-10 gap-1.5 px-4 sm:min-h-9"
                >
                  <Rocket className="size-4" aria-hidden="true" />
                  <span>Publish Update</span>
                </Button>
              ) : connectedProviders.length > 1 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      className="min-h-10 gap-1.5 px-4 sm:min-h-9"
                    >
                      <Rocket className="size-4" aria-hidden="true" />
                      <span>Publish Update</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    {connectedProviders.map((prov) => (
                      <DropdownMenuItem
                        key={prov.id}
                        onSelect={() => setPublishUpdateProvider(prov.id)}
                        className="cursor-pointer gap-2 py-2"
                      >
                        <HostingProviderLogo provider={prov.id} className="size-4" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-foreground">
                            {prov.label}
                          </p>
                          {prov.url ? (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {prov.url.replace(/^https?:\/\//i, '')}
                            </p>
                          ) : null}
                        </div>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Button asChild className="min-h-10 gap-1.5 px-4 sm:min-h-9">
                  <Link to={`/projects/${encodeURIComponent(project.id)}/deploy`}>
                    <Rocket className="size-4" aria-hidden="true" />
                    <span>Deploy Website</span>
                  </Link>
                </Button>
              )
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
                    : isSourceUpdateBlocking
                      ? 'Complete or wait for the pending version update before publishing.'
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

            {!isArchived && !isDeletionProcessing && !isSourceUpdateBlocking ? (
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
                isDeletionProcessing || isArchived || isSourceUpdateBlocking
                  ? undefined
                  : () => setEditOpen(true)
              }
              onUploadVersion={
                canUploadVersion ? () => setUploadVersionOpen(true) : undefined
              }
              onTogglePin={
                isDeletionProcessing || isArchived || isSourceUpdateBlocking
                  ? undefined
                  : handleTogglePin
              }
              isPinPending={isPinPending}
              onRestoreProject={
                isDeletionProcessing || !isArchived
                  ? undefined
                  : () => setRestoreOpen(true)
              }
              onDeleteProject={
                isDeletionProcessing || isSourceUpdateBlocking
                  ? undefined
                  : () => setDeleteOpen(true)
              }
            />
          </div>
        </div>
      </header>

      {/* URL-Persisted Project Workspace Tabs */}
      <nav
        aria-label="Project sections"
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {[
          { id: 'overview', label: 'Overview' },
          { id: 'deployments', label: 'Deployments' },
          {
            id: 'versions',
            label: latestVersionNumber > 0 ? `Versions (${latestVersionNumber})` : 'Versions',
          },
          { id: 'configuration', label: 'Configuration' },
          { id: 'settings', label: 'Settings' },
        ].map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`shrink-0 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                isActive
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </nav>

      {/* Active Tab Content */}
      {activeTab === 'overview' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="min-w-0 space-y-5 lg:col-span-7">
            <ProjectOverviewCards project={project} />
          </div>
          <div className="min-w-0 space-y-5 lg:col-span-5">
            <ProjectHostingSection project={project} canDeploy={canDeployWebsite} />
            <ProjectRepositorySection project={project} />
          </div>
        </div>
      ) : null}

      {activeTab === 'deployments' ? (
        <ProjectDeploymentsTab projectId={project.id} canDeploy={canDeployWebsite} />
      ) : null}

      {activeTab === 'versions' ? (
        <VersionHistory
          project={project}
          projectId={project.id}
          latestVersionNumber={latestVersionNumber}
          repositoryUrl={project.github?.repositoryUrl || null}
          canUploadVersion={canUploadVersion}
          canRestoreVersion={canUploadVersion}
          hasExistingHosting={hasExistingHosting}
          canDeploy={canDeployWebsite}
          onUploadVersion={() => setUploadVersionOpen(true)}
          onPublishUpdate={handleOpenPublishUpdate}
          onVersionRestored={() => {
            refetch()
          }}
        />
      ) : null}

      {activeTab === 'configuration' ? (
        <div className="space-y-5">
          <ProjectBuildConfigSection project={project} />
          <AutoDeploySettingsCard
            project={project}
            disabled={isArchived || isDeletionProcessing || isSourceUpdateBlocking}
            onUpdated={() => {
              refetch()
            }}
          />
        </div>
      ) : null}

      {activeTab === 'settings' ? (
        <div className="space-y-5">
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-base font-semibold text-foreground">
              General Settings
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Update your project name, description, or visibility settings.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isDeletionProcessing || isArchived || isSourceUpdateBlocking}
                onClick={() => setEditOpen(true)}
              >
                Edit Project Details
              </Button>
              {isArchived && !isDeletionProcessing ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRestoreOpen(true)}
                >
                  Restore Project
                </Button>
              ) : null}
            </div>
          </section>

          <section className="rounded-xl border border-destructive/30 bg-card p-5 shadow-sm">
            <h2 className="text-base font-semibold text-destructive">
              Danger Zone
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Deleting this project removes it from your workspace and can
              optionally clean up linked GitHub and hosting resources.
            </p>
            <div className="mt-4">
              <Button
                type="button"
                variant="destructive"
                disabled={isDeletionProcessing || isSourceUpdateBlocking}
                onClick={() => setDeleteOpen(true)}
              >
                Delete Project
              </Button>
            </div>
          </section>
        </div>
      ) : null}

      <UploadVersionDialog
        project={project}
        open={uploadVersionOpen}
        onOpenChange={setUploadVersionOpen}
        canDeploy={canDeployWebsite}
        hasExistingHosting={hasExistingHosting}
        onPublishUpdate={handleOpenPublishUpdate}
        onVersionSaved={() => {
          refetch()
        }}
        onViewHistory={handleScrollToHistory}
        onRefreshProject={() => refetch()}
      />

      <PublishUpdateDialog
        open={Boolean(publishUpdateProvider)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPublishUpdateProvider(null)
        }}
        project={project}
        provider={publishUpdateProvider}
        onConfirm={handleConfirmPublishUpdate}
      />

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

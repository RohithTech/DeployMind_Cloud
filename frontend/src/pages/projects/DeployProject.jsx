import { useEffect, useId, useRef, useState } from 'react'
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
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  RefreshCw,
  Rocket,
} from 'lucide-react'
import { DeploymentDetailsWorkspace } from '@/components/deployments/DeploymentDetailsWorkspace'
import { DeploymentConfirmDialog } from '@/components/projects/deploy/DeploymentConfirmDialog'
import { DeploymentFailure } from '@/components/projects/deploy/DeploymentFailure'
import { DeploymentReadiness } from '@/components/projects/deploy/DeploymentReadiness'
import { DeploymentSummary } from '@/components/projects/deploy/DeploymentSummary'
import { DeploymentWarnings } from '@/components/projects/deploy/DeploymentWarnings'
import { ProviderSelection } from '@/components/projects/deploy/ProviderSelection'
import { ProjectStepper } from '@/components/projects/new/ProjectStepper'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useDeploymentErrors, useDeployments } from '@/hooks/useDeployments'
import { useDeploymentLogs } from '@/hooks/useDeploymentLogs'
import { useDeploymentStatus } from '@/hooks/useDeploymentStatus'
import { useProject } from '@/hooks/useProject'
import { useNotificationStore } from '@/store/notificationStore'
import {
  isValidDeploymentId,
  normalizeDeploymentStatus,
  submitAsyncDeployment,
} from '@/services/deployment.service'
import {
  evaluateDeploymentReadiness,
  evaluateProviderCompatibility,
} from '@/utils/providerCompatibility'

export const DeployProject = () => {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const outletContext = useOutletContext()
  const setDynamicBreadcrumb = outletContext?.setDynamicBreadcrumb
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const prefersReducedMotion = useReducedMotion()
  const deployHintId = useId()
  const isFromWizard = Boolean(location.state?.fromWizard)

  const deployInFlightRef = useRef(false)
  const autoSubmitLockRef = useRef(false)
  const invalidatedTerminalKeyRef = useRef(null)

  const urlDeploymentId = searchParams.get('deploymentId')
  const trackedDeploymentId = isValidDeploymentId(urlDeploymentId)
    ? urlDeploymentId.trim()
    : null

  const publishUpdateState =
    location.state?.mode === 'publish_update' &&
    (location.state?.provider === 'render' ||
      location.state?.provider === 'cloudflare')
      ? { provider: location.state.provider }
      : null

  const [userSelectedProvider, setUserSelectedProvider] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [deploymentStartedAt, setDeploymentStartedAt] = useState(null)

  const {
    data: project,
    isLoading,
    isError,
    error,
    refetch,
  } = useProject(id)

  // Recover active deployment tracking on browser reload if URL didn't carry deploymentId
  const recentDeploymentsQuery = useDeployments({
    projectId: id,
    limit: 5,
    enabled: Boolean(id && !trackedDeploymentId),
  })

  useEffect(() => {
    if (!setDynamicBreadcrumb || !project?.name) return undefined

    setDynamicBreadcrumb({
      pathname: location.pathname,
      title: 'Deploy Project',
      backTo: '/projects',
      breadcrumbs: [
        { label: 'Projects', to: '/projects' },
        { label: project.name, to: `/projects/${encodeURIComponent(id)}` },
        { label: 'Deploy' },
      ],
    })

    return () => {
      setDynamicBreadcrumb((current) =>
        current?.pathname === location.pathname ? null : current
      )
    }
  }, [id, location.pathname, project?.name, setDynamicBreadcrumb])

  const compatibility = evaluateProviderCompatibility(project)
  const selectedProviderId =
    userSelectedProvider &&
    compatibility.supportedIds.includes(userSelectedProvider)
      ? userSelectedProvider
      : compatibility.autoSelectedProviderId ||
        compatibility.recommendedProviderId

  const readiness = evaluateDeploymentReadiness(project, selectedProviderId)

  const statusQuery = useDeploymentStatus({
    deploymentId: trackedDeploymentId,
    enabled: Boolean(trackedDeploymentId),
  })

  const latestDeployment = statusQuery.data || null
  const normalizedStatus = latestDeployment
    ? normalizeDeploymentStatus(latestDeployment.status)
    : null

  const logsQuery = useDeploymentLogs({
    deploymentId: trackedDeploymentId,
    isTerminal: Boolean(normalizedStatus?.isTerminal),
    enabled: Boolean(trackedDeploymentId),
  })

  const errorsQuery = useDeploymentErrors({
    deploymentId: trackedDeploymentId,
    enabled: Boolean(
      trackedDeploymentId &&
        (normalizedStatus?.isFailure || normalizedStatus?.isRecoveryRequired)
    ),
  })

  const logsState = trackedDeploymentId
    ? {
        logs: logsQuery.data?.logs || [],
        lastSequence: logsQuery.data?.lastSequence || 0,
        isFetching: logsQuery.isFetching,
        isLoading: logsQuery.isLoading,
        error:
          logsQuery.isError && !logsQuery.error?.canceled
            ? logsQuery.error
            : null,
      }
    : null

  // Invalidate user-scoped project & deployments caches and notify once on terminal status
  useEffect(() => {
    if (!normalizedStatus?.isTerminal || !latestDeployment?.deploymentId) return
    const key = `${latestDeployment.deploymentId}:${normalizedStatus.statusCode}`
    if (invalidatedTerminalKeyRef.current === key) return
    invalidatedTerminalKeyRef.current = key

    queryClient.invalidateQueries({ queryKey: ['projects', user?.id ?? null] })
    queryClient.invalidateQueries({
      queryKey: ['deployments-list', user?.id ?? null],
    })
    queryClient.invalidateQueries({
      queryKey: ['deployment-overview-stats', user?.id ?? null],
    })

    if (user?.id && project?.id) {
      const store = useNotificationStore.getState()
      const projectName = project.name || 'Your project'
      const target = `/projects/${encodeURIComponent(String(project.id))}/deploy?deploymentId=${encodeURIComponent(latestDeployment.deploymentId)}`

      if (normalizedStatus.isSuccess) {
        store.addNotification({
          userId: user.id,
          type: 'deployment_success',
          severity: 'success',
          title: 'Website live',
          message: `${projectName} has been deployed successfully.`,
          projectId: project.id,
          deploymentId: latestDeployment.deploymentId,
          target,
          dedupeKey: `deployment:${latestDeployment.deploymentId}:live`,
        })
      } else if (normalizedStatus.isCancelled) {
        store.addNotification({
          userId: user.id,
          type: 'deployment_cancelled',
          severity: 'warning',
          title: 'Deployment cancelled',
          message: `Deployment for ${projectName} was cancelled.`,
          projectId: project.id,
          deploymentId: latestDeployment.deploymentId,
          target,
          dedupeKey: `deployment:${latestDeployment.deploymentId}:cancelled`,
        })
      } else if (normalizedStatus.isFailure) {
        store.addNotification({
          userId: user.id,
          type: 'deployment_failed',
          severity: 'error',
          title: 'Deployment failed',
          message: `Review deployment logs for ${projectName}.`,
          projectId: project.id,
          deploymentId: latestDeployment.deploymentId,
          target,
          dedupeKey: `deployment:${latestDeployment.deploymentId}:failed`,
        })
      }
    }
  }, [
    latestDeployment,
    normalizedStatus,
    project?.id,
    project?.name,
    queryClient,
    user?.id,
  ])

  const startTrackingDeployment = (deploymentId) => {
    invalidatedTerminalKeyRef.current = null
    setSubmitError(null)
    const next = new URLSearchParams(searchParams)
    next.set('deploymentId', deploymentId)
    setSearchParams(next, { replace: true })
  }

  const triggerAsyncDeploy = async (providerId) => {
    if (!project?.id || !providerId || deployInFlightRef.current) return
    deployInFlightRef.current = true
    setConfirmOpen(false)
    setIsSubmitting(true)
    setSubmitError(null)
    setDeploymentStartedAt(Date.now())

    try {
      const accepted = await submitAsyncDeployment({
        projectId: project.id,
        provider: providerId,
      })

      startTrackingDeployment(accepted.deploymentId)
      queryClient.invalidateQueries({
        queryKey: ['deployments-list', user?.id ?? null],
      })
      queryClient.invalidateQueries({
        queryKey: ['deployment-overview-stats', user?.id ?? null],
      })

      if (user?.id) {
        useNotificationStore.getState().addNotification({
          userId: user.id,
          type: 'deployment_started',
          severity: 'info',
          title: 'Deployment queued',
          message: `${project.name || 'Your project'} has been queued for deployment.`,
          projectId: project.id,
          deploymentId: accepted.deploymentId,
          target: `/projects/${encodeURIComponent(String(project.id))}/deploy?deploymentId=${encodeURIComponent(accepted.deploymentId)}`,
          dedupeKey: `deployment:${accepted.deploymentId}:queued`,
        })
      }
    } catch (err) {
      if (!err?.canceled) {
        setSubmitError(err)
      }
    } finally {
      deployInFlightRef.current = false
      setIsSubmitting(false)
    }
  }

  const isSourceUpdateBlocking = Boolean(
    project?.sourceUpdate?.isBusy || project?.sourceUpdate?.requiresRecovery
  )

  // Support hand-off from PublishUpdateDialog using the new async endpoint
  useEffect(() => {
    if (
      !publishUpdateState ||
      !project?.id ||
      isSourceUpdateBlocking ||
      autoSubmitLockRef.current ||
      trackedDeploymentId
    ) {
      return
    }
    autoSubmitLockRef.current = true
    navigate(location.pathname, { replace: true, state: null })
    triggerAsyncDeploy(publishUpdateState.provider)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishUpdateState, project?.id, isSourceUpdateBlocking, trackedDeploymentId])

  const canStartDeploy = Boolean(
    project &&
      selectedProviderId &&
      !readiness.hasBlockers &&
      !isSourceUpdateBlocking &&
      !isSubmitting &&
      !trackedDeploymentId
  )

  const handleBackToSelection = () => {
    setSubmitError(null)
    setDeploymentStartedAt(null)
    invalidatedTerminalKeyRef.current = null
    const next = new URLSearchParams(searchParams)
    next.delete('deploymentId')
    setSearchParams(next, { replace: true })
  }

  const activeRecoveredDeployment = (
    recentDeploymentsQuery.data?.deployments || []
  ).find((d) => {
    const norm = normalizeDeploymentStatus(d.status)
    return !norm.isTerminal
  })

  const isAuthOrMissingError =
    error?.status === 400 ||
    error?.status === 401 ||
    error?.status === 403 ||
    error?.status === 404

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto w-full max-w-[1440px] space-y-5"
      >
        <span className="sr-only">Loading deployment configuration</span>
        <div className="h-6 w-56 animate-pulse rounded bg-secondary" />
        <div className="h-14 w-72 animate-pulse rounded-lg bg-secondary" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="h-52 animate-pulse rounded-xl bg-secondary" />
          <div className="h-52 animate-pulse rounded-xl bg-secondary" />
        </div>
      </div>
    )
  }

  if (isError || !project) {
    return (
      <div className="mx-auto w-full max-w-[1440px] space-y-5">
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-card p-6 text-center shadow-sm sm:p-10"
        >
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-100 text-destructive dark:bg-red-950/60">
            <AlertCircle className="size-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-foreground">
            Unable to load project for deployment
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            {error?.message ||
              'The requested project could not be loaded from your workspace.'}
          </p>
          <div className="mt-6 flex flex-col-reverse justify-center gap-2.5 sm:flex-row">
            <Button variant="outline" size="lg" asChild className="h-10 gap-1.5 px-5">
              <Link to="/projects">
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Back to Projects</span>
              </Link>
            </Button>
            {!isAuthOrMissingError ? (
              <Button
                type="button"
                size="lg"
                onClick={() => refetch()}
                className="h-10 gap-1.5 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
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

  const stepperCompleted = normalizedStatus?.isSuccess
    ? [0, 1, 2, 3]
    : [0, 1, 2]

  const renderMainContent = () => {
    if (trackedDeploymentId && statusQuery.isLoading && !latestDeployment) {
      return (
        <section
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-12 text-center shadow-sm"
        >
          <Loader2
            className="size-7 animate-spin text-primary"
            aria-hidden="true"
          />
          <h3 className="mt-4 text-base font-semibold text-foreground">
            Restoring deployment status…
          </h3>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            Loading current deployment progress from the server.
          </p>
        </section>
      )
    }

    if (trackedDeploymentId && statusQuery.isError && !latestDeployment) {
      return (
        <DeploymentFailure
          mode="submission_error"
          project={project}
          error={statusQuery.error}
          onBackToSelection={handleBackToSelection}
          onRetryStatusCheck={() => statusQuery.refetch()}
        />
      )
    }

    if (latestDeployment) {
      return (
        <DeploymentDetailsWorkspace
          project={project}
          deployment={latestDeployment}
          startedAt={deploymentStartedAt}
          isPolling={statusQuery.isFetching}
          pollError={
            statusQuery.isError && !statusQuery.error?.canceled
              ? statusQuery.error
              : null
          }
          logsState={logsState}
          diagnosticErrors={errorsQuery.data?.errors || []}
          errorsLoading={errorsQuery.isLoading}
          onBackToSelection={handleBackToSelection}
          onRetryStatusCheck={() => {
            statusQuery.refetch()
            logsQuery.refetch()
          }}
        />
      )
    }

    if (isSubmitting) {
      return (
        <section
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-12 text-center shadow-sm"
        >
          <Loader2
            className="size-8 animate-spin text-primary"
            aria-hidden="true"
          />
          <h3 className="mt-4 text-base font-semibold text-foreground">
            Queueing deployment…
          </h3>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            Submitting your deployment request to the background queue.
          </p>
        </section>
      )
    }

    if (submitError) {
      const isDuplicate = submitError.status === 409 && submitError.code === 'DUPLICATE_ACTIVE_DEPLOYMENT'
      return (
        <DeploymentFailure
          mode={isDuplicate ? 'duplicate_active' : 'submission_error'}
          project={project}
          error={submitError}
          onResumeExistingDeployment={startTrackingDeployment}
          onBackToSelection={handleBackToSelection}
        />
      )
    }

    return (
      <>
        {activeRecoveredDeployment ? (
          <div className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-accent/50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs leading-relaxed text-foreground">
              <p className="font-semibold">
                An active {activeRecoveredDeployment.provider} deployment is in
                progress
              </p>
              <p className="mt-0.5 text-muted-foreground">
                Status: {activeRecoveredDeployment.status}. Resume tracking it
                without starting a duplicate deployment.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                startTrackingDeployment(activeRecoveredDeployment.deploymentId)
              }
              className="shrink-0 bg-primary text-primary-foreground hover:bg-primary-hover"
            >
              Resume Tracking
            </Button>
          </div>
        ) : null}

        <DeploymentWarnings project={project} readiness={readiness} />

        <ProviderSelection
          compatibility={compatibility}
          selectedProviderId={selectedProviderId}
          onSelectProvider={(providerId) => {
            if (!isSubmitting && !trackedDeploymentId) {
              setUserSelectedProvider(providerId)
            }
          }}
        />

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            <DeploymentReadiness checks={readiness.checks} />
          </div>
          <div className="min-w-0 lg:col-span-5">
            <DeploymentSummary
              project={project}
              selectedProviderId={selectedProviderId}
            />
          </div>
        </div>

        <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Button
            variant="outline"
            size="lg"
            asChild
            className="h-10 w-full gap-1.5 sm:w-auto sm:px-5"
          >
            <Link to="/projects">
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back to Projects</span>
            </Link>
          </Button>

          <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
            {canStartDeploy ? (
              <Button
                type="button"
                size="lg"
                onClick={() => setConfirmOpen(true)}
                className="h-10 w-full gap-2 bg-primary px-6 text-primary-foreground hover:bg-primary-hover sm:w-auto"
              >
                <Rocket className="size-4" aria-hidden="true" />
                <span>Deploy Website</span>
              </Button>
            ) : (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      aria-describedby={deployHintId}
                      className="inline-flex w-full rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-auto"
                    >
                      <Button
                        type="button"
                        disabled
                        size="lg"
                        className="h-10 w-full gap-2 bg-primary px-6 text-primary-foreground sm:w-auto"
                      >
                        <Rocket className="size-4" aria-hidden="true" />
                        <span>Deploy Website</span>
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" align="end">
                    Complete the required checks above before deploying.
                  </TooltipContent>
                </Tooltip>
                <p
                  id={deployHintId}
                  className="text-center text-xs text-muted-foreground sm:text-right"
                >
                  Complete the required checks above before deploying.
                </p>
              </>
            )}
          </div>
        </div>
      </>
    )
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
      <header className="min-w-0">
        <h2 className="break-words text-2xl font-semibold tracking-tight text-foreground sm:text-[26px]">
          {latestDeployment && normalizedStatus?.isSuccess
            ? `${project.name} is live`
            : latestDeployment
              ? `Deploying ${project.name}`
              : `Deploy ${project.name}`}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {latestDeployment
            ? 'Live status and build logs from the background deployment queue.'
            : 'Review project details, choose a supported cloud provider, and queue your deployment.'}
        </p>
      </header>

      {isFromWizard ? (
        <ProjectStepper currentStep={3} completedSteps={stepperCompleted} />
      ) : null}

      {renderMainContent()}

      <DeploymentConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        project={project}
        providerId={selectedProviderId}
        isSubmitting={isSubmitting}
        onConfirm={() => triggerAsyncDeploy(selectedProviderId)}
      />
    </motion.div>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation, useOutletContext, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCcw,
} from 'lucide-react'
import { DeploymentConfirmDialog } from '@/components/projects/deploy/DeploymentConfirmDialog'
import { DeploymentFailure } from '@/components/projects/deploy/DeploymentFailure'
import { DeploymentProgress } from '@/components/projects/deploy/DeploymentProgress'
import { DeploymentReadiness } from '@/components/projects/deploy/DeploymentReadiness'
import { DeploymentSuccess } from '@/components/projects/deploy/DeploymentSuccess'
import { DeploymentSummary } from '@/components/projects/deploy/DeploymentSummary'
import { DeploymentWarnings } from '@/components/projects/deploy/DeploymentWarnings'
import { ProviderSelection } from '@/components/projects/deploy/ProviderSelection'
import { ProjectStepper } from '@/components/projects/new/ProjectStepper'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useDeploymentLogs } from '@/hooks/useDeploymentLogs'
import { useDeploymentStatus } from '@/hooks/useDeploymentStatus'
import { useProject } from '@/hooks/useProject'
import {
  deployToCloudflare,
  deployToRender,
  normalizeDeploymentStatus,
  retryCloudflareDeployment,
  retryRenderDeployment,
} from '@/services/deployment.service'
import {
  evaluateDeploymentReadiness,
  evaluateProviderCompatibility,
} from '@/utils/providerCompatibility'

const stripRetryToken = (response) => {
  if (!response || typeof response !== 'object') return response
  const copy = { ...response }
  delete copy.retryToken
  return copy
}

export const DeployProject = () => {
  const { id } = useParams()
  const location = useLocation()
  const outletContext = useOutletContext()
  const setDynamicBreadcrumb = outletContext?.setDynamicBreadcrumb
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const prefersReducedMotion = useReducedMotion()
  const deployHintId = useId()
  const isFromWizard = Boolean(location.state?.fromWizard)

  const deployInFlightRef = useRef(false)
  const retryInFlightRef = useRef(false)
  const invalidatedTerminalKeyRef = useRef(null)
  // Kept strictly in ephemeral React memory — never rendered, logged, or persisted
  const retryTokenRef = useRef(null)

  const [userSelectedProvider, setUserSelectedProvider] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [retryConfirmOpen, setRetryConfirmOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRetryingDeployment, setIsRetryingDeployment] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [activeDeployment, setActiveDeployment] = useState(null)
  const [deploymentStartedAt, setDeploymentStartedAt] = useState(null)
  const [previousAttempts, setPreviousAttempts] = useState([])

  // Clear ephemeral retry token on unmount (including navigation away or logout)
  useEffect(() => {
    return () => {
      retryTokenRef.current = null
    }
  }, [])

  const {
    data: project,
    isLoading,
    isError,
    error,
    refetch,
  } = useProject(id)

  // Publish the resolved project name to the shared Navbar breadcrumb
  useEffect(() => {
    if (!setDynamicBreadcrumb || !project?.name) return undefined

    setDynamicBreadcrumb({
      pathname: location.pathname,
      title: 'Deploy Project',
      backTo: '/projects',
      breadcrumbs: [
        { label: 'Projects', to: '/projects' },
        { label: project.name },
        { label: 'Deploy' },
      ],
    })

    return () => {
      setDynamicBreadcrumb((current) =>
        current?.pathname === location.pathname ? null : current
      )
    }
  }, [location.pathname, project?.name, setDynamicBreadcrumb])

  const compatibility = evaluateProviderCompatibility(project)

  const selectedProviderId =
    userSelectedProvider &&
    compatibility.supportedIds.includes(userSelectedProvider)
      ? userSelectedProvider
      : compatibility.autoSelectedProviderId ||
        compatibility.recommendedProviderId

  const readiness = evaluateDeploymentReadiness(project, selectedProviderId)

  const statusQuery = useDeploymentStatus({
    projectId: project?.id ?? id,
    provider: activeDeployment?.provider ?? null,
    targetId: activeDeployment?.targetId ?? null,
    deployId: activeDeployment?.deployId ?? null,
    enabled: Boolean(activeDeployment?.targetId && activeDeployment?.deployId),
  })

  const latestDeployment = statusQuery.data
    ? {
        ...activeDeployment,
        ...stripRetryToken(statusQuery.data),
        liveUrl: statusQuery.data.liveUrl || activeDeployment?.liveUrl || null,
      }
    : activeDeployment

  const normalizedStatus = latestDeployment
    ? normalizeDeploymentStatus(latestDeployment.status)
    : null

  const logsQuery = useDeploymentLogs({
    projectId: project?.id ?? id,
    provider: latestDeployment?.provider ?? null,
    targetId: latestDeployment?.targetId ?? null,
    deployId: latestDeployment?.deployId ?? null,
    isTerminal: Boolean(normalizedStatus?.isTerminal),
    enabled: Boolean(latestDeployment?.targetId && latestDeployment?.deployId),
  })

  const logsState = latestDeployment?.deployId
    ? {
        logs: logsQuery.data?.logs || [],
        lastSequence: logsQuery.data?.lastSequence || 0,
        logsAvailable: logsQuery.data?.logsAvailable ?? null,
        logsNote: logsQuery.data?.logsNote ?? null,
        isFetching: logsQuery.isFetching,
        error:
          logsQuery.isError && !logsQuery.error?.canceled
            ? logsQuery.error
            : null,
      }
    : null

  const completedAt =
    normalizedStatus?.isTerminal && statusQuery.dataUpdatedAt
      ? statusQuery.dataUpdatedAt
      : normalizedStatus?.isTerminal
        ? deploymentStartedAt
        : null

  // Invalidate user-scoped project caches once a deployment reaches terminal state
  useEffect(() => {
    if (!normalizedStatus?.isTerminal || !latestDeployment?.deployId) return
    const key = `${latestDeployment.provider}:${latestDeployment.deployId}:${normalizedStatus.statusCode}`
    if (invalidatedTerminalKeyRef.current === key) return
    invalidatedTerminalKeyRef.current = key
    queryClient.invalidateQueries({
      queryKey: ['projects', user?.id ?? null],
    })
  }, [normalizedStatus, latestDeployment, queryClient, user?.id])

  const canStartDeploy = Boolean(
    project &&
      selectedProviderId &&
      !readiness.hasBlockers &&
      !isSubmitting &&
      !activeDeployment
  )

  const canRetryCurrentFailure = Boolean(
    latestDeployment?.targetId &&
      (latestDeployment.provider === 'render' ||
        latestDeployment.provider === 'cloudflare') &&
      (normalizedStatus?.isFailure || normalizedStatus?.isCancelled) &&
      !submitError?.uncertainOutcome &&
      !isRetryingDeployment
  )

  const handleConfirmDeployment = async () => {
    if (!project?.id || !selectedProviderId || deployInFlightRef.current) return

    deployInFlightRef.current = true
    setConfirmOpen(false)
    setIsSubmitting(true)
    setSubmitError(null)
    retryTokenRef.current = null
    const startTs = Date.now()

    try {
      const response =
        selectedProviderId === 'render'
          ? await deployToRender(project.id)
          : await deployToCloudflare(project.id)

      retryTokenRef.current = response.retryToken || null
      setDeploymentStartedAt(startTs)
      setActiveDeployment(stripRetryToken(response))
      queryClient.invalidateQueries({
        queryKey: ['projects', user?.id ?? null],
      })
    } catch (err) {
      if (err?.retryToken) {
        retryTokenRef.current = err.retryToken
      }
      setSubmitError(stripRetryToken(err))
      if (err?.deployId && (err.serviceId || err.cloudflareProjectName)) {
        setDeploymentStartedAt(startTs)
        setActiveDeployment({
          provider: selectedProviderId,
          projectId: project.id,
          projectName: project.name,
          framework: project.detectedFramework,
          targetId:
            selectedProviderId === 'render'
              ? err.serviceId
              : err.cloudflareProjectName,
          serviceId: err.serviceId || null,
          cloudflareProjectName: err.cloudflareProjectName || null,
          deployId: err.deployId,
          status: err.status || 'unknown',
          rawStatus: err.rawStatus || null,
          liveUrl: err.liveUrl || null,
          error: err.message,
        })
      }
      queryClient.invalidateQueries({
        queryKey: ['projects', user?.id ?? null],
      })
    } finally {
      deployInFlightRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleConfirmRetryDeployment = async () => {
    if (
      !latestDeployment?.targetId ||
      !latestDeployment?.provider ||
      retryInFlightRef.current
    ) {
      return
    }

    retryInFlightRef.current = true
    setIsRetryingDeployment(true)
    setRetryConfirmOpen(false)
    const startTs = Date.now()

    const prevRecord = {
      deployId: latestDeployment.deployId,
      status: latestDeployment.status,
      provider: latestDeployment.provider,
    }

    try {
      const response =
        latestDeployment.provider === 'render'
          ? await retryRenderDeployment(latestDeployment.targetId, {
              clearCache: 'clear',
              retryToken: retryTokenRef.current,
            })
          : await retryCloudflareDeployment(latestDeployment.targetId, {
              deployId: latestDeployment.deployId,
              retryToken: retryTokenRef.current,
            })

      retryTokenRef.current = response.retryToken || retryTokenRef.current
      setPreviousAttempts((prev) => [...prev, prevRecord])
      setSubmitError(null)
      setDeploymentStartedAt(startTs)
      invalidatedTerminalKeyRef.current = null
      setActiveDeployment(stripRetryToken(response))
      queryClient.invalidateQueries({
        queryKey: ['projects', user?.id ?? null],
      })
    } catch (err) {
      if (err?.retryToken) {
        retryTokenRef.current = err.retryToken
      }
      setSubmitError(stripRetryToken(err))
      if (err?.deployId && err.deployId !== latestDeployment.deployId) {
        setPreviousAttempts((prev) => [...prev, prevRecord])
        setDeploymentStartedAt(startTs)
        invalidatedTerminalKeyRef.current = null
        setActiveDeployment({
          ...latestDeployment,
          deployId: err.deployId,
          status: err.status || 'unknown',
          rawStatus: err.rawStatus || null,
          error: err.message,
        })
      }
    } finally {
      retryInFlightRef.current = false
      setIsRetryingDeployment(false)
    }
  }

  const handleBackToSelection = () => {
    setSubmitError(null)
    setActiveDeployment(null)
    setDeploymentStartedAt(null)
    setPreviousAttempts([])
    invalidatedTerminalKeyRef.current = null
    retryTokenRef.current = null
  }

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
        <div className="h-5 w-56 animate-pulse rounded bg-secondary" />
        <div className="h-14 w-72 animate-pulse rounded-lg bg-secondary" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="h-52 animate-pulse rounded-xl bg-secondary" />
          <div className="h-52 animate-pulse rounded-xl bg-secondary" />
        </div>
        <div className="h-64 animate-pulse rounded-xl bg-secondary" />
      </div>
    )
  }

  if (isError || !project) {
    return (
      <div className="mx-auto w-full max-w-[1440px] space-y-5">
        <div
          role="alert"
          className="rounded-xl border border-destructive/25 bg-card p-6 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-10"
        >
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-100 text-destructive">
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
            <Button
              variant="outline"
              size="lg"
              asChild
              className="h-10 gap-1.5 px-5"
            >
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
    if (latestDeployment && normalizedStatus?.isSuccess) {
      return (
        <DeploymentSuccess
          project={project}
          deployment={latestDeployment}
          startedAt={deploymentStartedAt}
          completedAt={completedAt}
          logsState={logsState}
        />
      )
    }

    if (
      latestDeployment &&
      (normalizedStatus?.isFailure || normalizedStatus?.isCancelled)
    ) {
      return (
        <DeploymentFailure
          mode={submitError?.uncertainOutcome ? 'uncertain' : 'failed'}
          project={project}
          deployment={latestDeployment}
          error={submitError}
          logsState={logsState}
          previousAttempts={previousAttempts}
          canRetryDeployment={canRetryCurrentFailure}
          isRetryingDeployment={isRetryingDeployment}
          onRequestRetryDeployment={() => setRetryConfirmOpen(true)}
          onBackToSelection={handleBackToSelection}
          onRetryStatusCheck={() => {
            statusQuery.refetch()
            logsQuery.refetch()
          }}
        />
      )
    }

    if (latestDeployment) {
      return (
        <DeploymentProgress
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
          previousAttempts={previousAttempts}
          onRetryStatusCheck={() => {
            statusQuery.refetch()
            logsQuery.refetch()
          }}
        />
      )
    }

    if (isSubmitting && !latestDeployment) {
      return (
        <section
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        >
          <Loader2
            className="size-8 animate-spin text-primary"
            aria-hidden="true"
          />
          <h3 className="mt-4 text-base font-semibold text-foreground">
            Starting publication…
          </h3>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
            Sending your project to{' '}
            {selectedProviderId === 'render' ? 'Render' : 'Cloudflare Pages'}.
            Please keep this page open until the hosting platform confirms
            acceptance.
          </p>
        </section>
      )
    }

    if (submitError) {
      return (
        <DeploymentFailure
          mode={submitError.uncertainOutcome ? 'uncertain' : 'submission_error'}
          project={project}
          error={submitError}
          onBackToSelection={handleBackToSelection}
        />
      )
    }

    return (
      <>
        <DeploymentWarnings project={project} readiness={readiness} />

        <ProviderSelection
          compatibility={compatibility}
          selectedProviderId={selectedProviderId}
          onSelectProvider={(providerId) => {
            if (!isSubmitting && !activeDeployment) {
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

        <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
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
                <span>Publish Website</span>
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
                        className="h-10 w-full gap-2 bg-primary px-6 text-primary-foreground hover:bg-primary-hover sm:w-auto"
                      >
                        <Rocket className="size-4" aria-hidden="true" />
                        <span>Publish Website</span>
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" align="end">
                    Complete the required checks above before publishing.
                  </TooltipContent>
                </Tooltip>
                <p
                  id={deployHintId}
                  className="text-center text-xs text-muted-foreground sm:text-right"
                >
                  Complete the required checks listed above before publishing.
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
            ? `Publish ${project.name}`
            : latestDeployment &&
                (normalizedStatus?.isFailure || normalizedStatus?.isCancelled)
              ? `Publishing ${project.name}`
              : latestDeployment
                ? `Publishing ${project.name}`
                : submitError
                  ? `Publishing ${project.name}`
                  : 'Choose where to publish'}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {latestDeployment && normalizedStatus?.isSuccess
            ? 'Your website publishing result and link are shown below.'
            : (latestDeployment &&
                  (normalizedStatus?.isFailure ||
                    normalizedStatus?.isCancelled)) ||
                submitError
              ? 'Review what happened and follow the suggested next steps.'
              : latestDeployment
                ? 'Follow your website publishing progress below.'
                : 'Select a hosting platform for your website.'}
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
        onConfirm={handleConfirmDeployment}
      />

      {/* Explicit Retry Deployment confirmation dialog */}
      <Dialog
        open={retryConfirmOpen}
        onOpenChange={(nextOpen) => {
          if (!isRetryingDeployment) setRetryConfirmOpen(nextOpen)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="size-4 text-primary" aria-hidden="true" />
              <span>Try publishing again?</span>
            </DialogTitle>
            <DialogDescription>
              This will start a new attempt on your existing{' '}
              <strong>{latestDeployment?.provider || 'hosting'}</strong>{' '}
              platform. Your ZIP file will not be re-uploaded and no duplicate
              GitHub repository will be created.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isRetryingDeployment}
              onClick={() => setRetryConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isRetryingDeployment}
              onClick={handleConfirmRetryDeployment}
              className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary-hover"
            >
              {isRetryingDeployment ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="size-4" aria-hidden="true" />
              )}
              <span>Try Again</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </motion.div>
  )
}

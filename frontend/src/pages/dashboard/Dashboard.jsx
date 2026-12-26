import { useMemo } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { ActiveOperationsSection } from '@/components/dashboard/ActiveOperationsSection'
import { DashboardStats } from '@/components/dashboard/DashboardStats'
import { GettingStarted } from '@/components/dashboard/GettingStarted'
import { RecentDeploymentsTable } from '@/components/dashboard/RecentDeploymentsTable'
import { RecentProjects } from '@/components/dashboard/RecentProjects'
import { WelcomeBanner } from '@/components/dashboard/WelcomeBanner'
import { Button } from '@/components/ui/button'
import {
  useDeploymentOverviewStats,
  useDeployments,
} from '@/hooks/useDeployments'
import { useProjects } from '@/hooks/useProjects'
import { useStagedOperations } from '@/hooks/useStagedUploads'
import { normalizeDeploymentStatus } from '@/services/deployment.service'
import { mapProjectForDashboard } from '@/services/project.service'

const DASHBOARD_PROJECTS_PARAMS = {
  page: 1,
  limit: 5,
  archived: false,
  pinFirst: false,
  sortBy: 'updatedAt',
  sortOrder: 'desc',
}

export const Dashboard = () => {
  const prefersReducedMotion = useReducedMotion()

  const projectsQuery = useProjects(DASHBOARD_PROJECTS_PARAMS)
  const deploymentStatsQuery = useDeploymentOverviewStats()
  const recentDeploymentsQuery = useDeployments({ page: 1, limit: 5 })
  const stagedQuery = useStagedOperations({ limit: 20 })

  const errorMessage =
    projectsQuery.isError && !projectsQuery.error?.canceled
      ? projectsQuery.error?.message ||
        'Unable to load your projects. Please try again.'
      : null

  const isAuthError =
    projectsQuery.isError &&
    (projectsQuery.error?.status === 401 || projectsQuery.error?.status === 403)
  const canRetry = Boolean(errorMessage && !isAuthError)

  const totalProjects = projectsQuery.isSuccess
    ? typeof projectsQuery.data.counts?.active === 'number'
      ? projectsQuery.data.counts.active
      : projectsQuery.data.pagination.total
    : null
  const isFirstTimeUser = projectsQuery.isSuccess && totalProjects === 0

  const mappedProjects = useMemo(
    () =>
      projectsQuery.isSuccess
        ? projectsQuery.data.projects.map(mapProjectForDashboard).filter(Boolean)
        : [],
    [projectsQuery.data?.projects, projectsQuery.isSuccess]
  )

  const projectNameById = useMemo(() => {
    const map = new Map()
    for (const proj of projectsQuery.data?.projects || []) {
      const id = proj?.id ?? proj?._id
      if (id && proj?.name) {
        map.set(String(id), proj.name)
      }
    }
    return map
  }, [projectsQuery.data?.projects])

  const recentDeployments = recentDeploymentsQuery.data?.deployments || []
  const activeDeployments = useMemo(
    () =>
      recentDeployments.filter((dep) => {
        const norm = normalizeDeploymentStatus(dep.status)
        return !norm.isTerminal || norm.isRecoveryRequired
      }),
    [recentDeployments]
  )

  const isRefreshing =
    projectsQuery.isFetching ||
    deploymentStatsQuery.isFetching ||
    recentDeploymentsQuery.isFetching

  const handleRefresh = () => {
    projectsQuery.refetch()
    deploymentStatsQuery.refetch()
    recentDeploymentsQuery.refetch()
    stagedQuery.refetch()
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
      className="mx-auto w-full max-w-[1440px] space-y-6"
    >
      <WelcomeBanner onRefresh={handleRefresh} isRefreshing={isRefreshing} />

      {projectsQuery.isLoading ? (
        <div role="status" aria-live="polite" className="space-y-5">
          <span className="sr-only">Loading dashboard content</span>
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-xl bg-secondary"
              />
            ))}
          </div>
          <div className="h-56 animate-pulse rounded-xl bg-secondary" />
        </div>
      ) : errorMessage ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center rounded-xl border border-destructive/25 bg-card px-5 py-12 text-center shadow-sm"
        >
          <div className="flex size-12 items-center justify-center rounded-full bg-red-50 text-destructive dark:bg-red-950/50">
            <AlertCircle className="size-6" aria-hidden="true" />
          </div>
          <h3 className="mt-3.5 text-base font-semibold text-foreground">
            Unable to load your dashboard
          </h3>
          <p className="mt-1 max-w-md break-words text-sm text-muted-foreground">
            {errorMessage}
          </p>
          {canRetry ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={handleRefresh}
              className="mt-5 h-10 gap-1.5 px-5"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          ) : null}
        </section>
      ) : isFirstTimeUser ? (
        <GettingStarted />
      ) : (
        <>
          <DashboardStats
            totalProjects={totalProjects}
            projectsLoading={projectsQuery.isLoading}
            projectsError={projectsQuery.isError}
            deploymentStats={deploymentStatsQuery.data}
            deploymentsLoading={deploymentStatsQuery.isLoading}
            deploymentsError={deploymentStatsQuery.isError}
          />

          <ActiveOperationsSection
            stagedOperations={stagedQuery.data?.operations || []}
            activeDeployments={activeDeployments}
            projectNameById={projectNameById}
          />

          <RecentProjects
            projects={mappedProjects}
            totalCount={totalProjects}
            loading={false}
            error={null}
            isUnavailable={false}
          />

          <RecentDeploymentsTable
            deployments={recentDeployments}
            projectNameById={projectNameById}
            isLoading={recentDeploymentsQuery.isLoading}
            isError={recentDeploymentsQuery.isError}
            error={recentDeploymentsQuery.error}
          />
        </>
      )}
    </motion.div>
  )
}

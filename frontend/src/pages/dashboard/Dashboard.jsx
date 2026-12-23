import { motion, useReducedMotion } from 'motion/react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { GettingStarted } from '@/components/dashboard/GettingStarted'
import { QuickActions } from '@/components/dashboard/QuickActions'
import { RecentActivity } from '@/components/dashboard/RecentActivity'
import { RecentProjects } from '@/components/dashboard/RecentProjects'
import { WelcomeBanner } from '@/components/dashboard/WelcomeBanner'
import { Button } from '@/components/ui/button'
import { useProjects } from '@/hooks/useProjects'
import {
  deriveRecentProjectUpdates,
  mapProjectForDashboard,
} from '@/services/project.service'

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
  const {
    data,
    isLoading,
    isError,
    isSuccess,
    error,
    refetch,
  } = useProjects(DASHBOARD_PROJECTS_PARAMS)

  const errorMessage =
    isError && !error?.canceled
      ? error?.message || 'Unable to load your projects. Please try again.'
      : null

  const isAuthError =
    isError && (error?.status === 401 || error?.status === 403)

  const canRetry = Boolean(errorMessage && !isAuthError)

  const totalProjects = isSuccess
    ? typeof data.counts?.active === 'number'
      ? data.counts.active
      : data.pagination.total
    : null
  const isFirstTimeUser = isSuccess && totalProjects === 0

  const mappedProjects = isSuccess
    ? data.projects.map(mapProjectForDashboard).filter(Boolean)
    : []

  const recentProjectUpdates = isSuccess
    ? deriveRecentProjectUpdates(data.projects, 5)
    : []

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="mx-auto w-full max-w-[1440px] space-y-5 lg:space-y-6"
    >
      <WelcomeBanner projectCount={totalProjects} />

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="space-y-5"
        >
          <span className="sr-only">Loading dashboard content</span>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5">
            <div className="h-44 animate-pulse rounded-xl bg-secondary lg:col-span-5 xl:col-span-4" />
            <div className="h-44 animate-pulse rounded-xl bg-secondary lg:col-span-7 xl:col-span-8" />
          </div>
          <div className="h-56 animate-pulse rounded-xl bg-secondary" />
        </div>
      ) : errorMessage ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center rounded-xl border border-destructive/25 bg-card px-5 py-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        >
          <div className="flex size-12 items-center justify-center rounded-full bg-red-50 text-destructive">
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
              onClick={() => refetch()}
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
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5">
            <div className="min-w-0 lg:col-span-5 xl:col-span-4">
              <QuickActions />
            </div>
            <div className="min-w-0 lg:col-span-7 xl:col-span-8">
              <RecentActivity
                title="Recent project updates"
                subtitle="Recent changes to your projects"
                emptyTitle="No recent updates yet"
                emptyDescription="Updates will appear here as you create and change your projects."
                errorTitle="Could not load project updates"
                activities={recentProjectUpdates}
                loading={false}
                error={null}
                isUnavailable={false}
              />
            </div>
          </div>

          <RecentProjects
            projects={mappedProjects}
            totalCount={totalProjects}
            loading={false}
            error={null}
            isUnavailable={false}
          />
        </>
      )}
    </motion.div>
  )
}

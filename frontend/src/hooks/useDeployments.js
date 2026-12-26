import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import {
  getDeploymentErrors,
  isValidDeploymentId,
  listDeployments,
  normalizeDeploymentStatus,
} from '@/services/deployment.service'

const ACTIVE_LIST_POLL_MS = 6000

/**
 * Fetches paginated cloud deployment history owned by the authenticated user
 * via GET /api/deployments. Automatically refreshes while any listed deployment
 * is non-terminal.
 */
export const useDeployments = ({
  page = 1,
  limit = 20,
  projectId = null,
  provider = null,
  status = null,
  enabled = true,
} = {}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null

  return useQuery({
    queryKey: [
      'deployments-list',
      userId,
      page,
      limit,
      projectId ?? null,
      provider ?? null,
      status ?? null,
    ],
    queryFn: ({ signal }) =>
      listDeployments({ page, limit, projectId, provider, status }, { signal }),
    enabled: Boolean(enabled && isAuthenticated && userId),
    refetchInterval: (query) => {
      const items = query.state.data?.deployments || []
      const hasActive = items.some((item) => {
        const norm = normalizeDeploymentStatus(item.status)
        return !norm.isTerminal && !norm.isRecoveryRequired
      })
      return hasActive ? ACTIVE_LIST_POLL_MS : false
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 2000,
  })
}

/**
 * Fetches accurate global deployment totals directly from backend
 * pagination.total using lightweight limit=1 filtered requests.
 * Never computes global statistics from a single paginated page.
 */
export const useDeploymentOverviewStats = ({ enabled = true } = {}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null

  return useQuery({
    queryKey: ['deployment-overview-stats', userId],
    queryFn: async ({ signal }) => {
      const [all, live, failed, recovery] = await Promise.all([
        listDeployments({ page: 1, limit: 1 }, { signal }),
        listDeployments({ page: 1, limit: 1, status: 'live' }, { signal }),
        listDeployments({ page: 1, limit: 1, status: 'failed' }, { signal }),
        listDeployments(
          { page: 1, limit: 1, status: 'recovery_required' },
          { signal }
        ),
      ])

      return {
        total: all.pagination?.total ?? 0,
        live: live.pagination?.total ?? 0,
        failed: failed.pagination?.total ?? 0,
        recoveryRequired: recovery.pagination?.total ?? 0,
      }
    },
    enabled: Boolean(enabled && isAuthenticated && userId),
    refetchOnWindowFocus: true,
    staleTime: 10000,
    retry: false,
  })
}

/**
 * Fetches structured rule-based deployment errors for a deployment via
 * GET /api/deployments/:deploymentId/errors.
 */
export const useDeploymentErrors = ({ deploymentId, enabled = true } = {}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null

  return useQuery({
    queryKey: ['deployment-errors', userId, deploymentId ?? null],
    queryFn: ({ signal }) => getDeploymentErrors(deploymentId, { signal }),
    enabled: Boolean(
      enabled && isAuthenticated && userId && isValidDeploymentId(deploymentId)
    ),
    retry: false,
    staleTime: 5000,
  })
}

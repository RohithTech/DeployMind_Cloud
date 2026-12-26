import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import {
  getDeploymentById,
  isValidDeploymentId,
  normalizeDeploymentStatus,
} from '@/services/deployment.service'

const DEFAULT_POLL_MS = 4000
const MIN_BACKOFF_MS = 5000
const MAX_BACKOFF_MS = 60000

const getNextPollInterval = (query) => {
  const error = query.state.error
  if (error) {
    if (
      error.status === 400 ||
      error.status === 401 ||
      error.status === 403 ||
      error.status === 404
    ) {
      return false
    }

    if (error.status === 429 && typeof error.retryAfterSeconds === 'number') {
      return Math.min(
        MAX_BACKOFF_MS,
        Math.max(MIN_BACKOFF_MS, error.retryAfterSeconds * 1000)
      )
    }

    return 12000
  }

  const data = query.state.data
  if (!data) {
    return DEFAULT_POLL_MS
  }

  const normalized = normalizeDeploymentStatus(data.status)
  if (normalized.isTerminal) {
    return false
  }

  return DEFAULT_POLL_MS
}

/**
 * Monitors an async BullMQ deployment via GET /api/deployments/:deploymentId.
 * - Query key scoped by authenticated userId and deploymentId.
 * - Stops polling automatically on terminal states (live, failed, cancelled),
 *   unmount, logout, or 4xx client errors.
 * - Never triggers a new deployment submission.
 */
export const useDeploymentStatus = ({ deploymentId, enabled = true }) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null

  const canPoll = Boolean(
    enabled && isAuthenticated && userId && isValidDeploymentId(deploymentId)
  )

  return useQuery({
    queryKey: ['deployment', userId, deploymentId ?? null],
    queryFn: ({ signal }) => getDeploymentById(deploymentId, { signal }),
    enabled: canPoll,
    refetchInterval: getNextPollInterval,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  })
}

import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import {
  getCloudflareDeploymentStatus,
  getRenderDeploymentStatus,
  normalizeDeploymentStatus,
} from '@/services/deployment.service'

const DEFAULT_RENDER_POLL_MS = 5000
const DEFAULT_CLOUDFLARE_POLL_MS = 4000
const MIN_BACKOFF_MS = 5000
const MAX_BACKOFF_MS = 60000

const getNextPollInterval = (query, provider) => {
  const error = query.state.error
  if (error) {
    // Stop polling automatically on terminal client/auth/not-found errors
    if (
      error.status === 400 ||
      error.status === 401 ||
      error.status === 403 ||
      error.status === 404
    ) {
      return false
    }

    // Respect server Retry-After header when rate limited
    if (error.status === 429 && typeof error.retryAfterSeconds === 'number') {
      return Math.min(
        MAX_BACKOFF_MS,
        Math.max(MIN_BACKOFF_MS, error.retryAfterSeconds * 1000)
      )
    }

    // Slow down polling during temporary errors instead of hammering the backend
    return 12000
  }

  const data = query.state.data
  if (!data) {
    return provider === 'render'
      ? DEFAULT_RENDER_POLL_MS
      : DEFAULT_CLOUDFLARE_POLL_MS
  }

  const normalized = normalizeDeploymentStatus(data.status)
  if (normalized.isTerminal) {
    return false
  }

  return provider === 'render'
    ? DEFAULT_RENDER_POLL_MS
    : DEFAULT_CLOUDFLARE_POLL_MS
}

/**
 * Monitors an active Render or Cloudflare Pages deployment via TanStack Query.
 * - Query key scoped by authenticated user, project, provider, targetId, and deployId.
 * - Automatically stops on terminal status, unmount, or logout.
 * - Pauses polling in background tabs and respects Retry-After backoff.
 * - Never triggers a new deployment submission.
 */
export const useDeploymentStatus = ({
  projectId,
  provider,
  targetId,
  deployId,
  enabled = true,
}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null

  const canPoll = Boolean(
    enabled &&
      isAuthenticated &&
      userId &&
      projectId &&
      (provider === 'render' || provider === 'cloudflare') &&
      targetId &&
      deployId
  )

  return useQuery({
    queryKey: [
      'deployments',
      userId,
      projectId ?? null,
      provider ?? null,
      targetId ?? null,
      deployId ?? null,
    ],
    queryFn: ({ signal }) =>
      provider === 'render'
        ? getRenderDeploymentStatus(targetId, deployId, { signal })
        : getCloudflareDeploymentStatus(targetId, deployId, { signal }),
    enabled: canPoll,
    refetchInterval: (query) => getNextPollInterval(query, provider),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  })
}

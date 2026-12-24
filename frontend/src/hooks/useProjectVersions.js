import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { getProjectVersions } from '@/services/project.service'

const shouldRetryVersionList = (failureCount, error) => {
  if (failureCount >= 1) return false
  if (!error || error.canceled) return false

  const status = error.status
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false
  }
  if (error.code === 'INVALID_RESPONSE') {
    return false
  }

  return status === 0 || status >= 500
}

/**
 * Authenticated TanStack Query hook for paginated project version history.
 * Query key is strictly scoped to user.id, projectId, page, and limit.
 */
export const useProjectVersions = (
  projectId,
  { page = 1, limit = 10 } = {},
  options = {}
) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null
  const cleanId =
    typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1
  const safeLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, 50) : 10

  return useQuery({
    queryKey: ['project-versions', userId, cleanId, safePage, safeLimit],
    queryFn: ({ signal }) =>
      getProjectVersions(
        cleanId,
        { page: safePage, limit: safeLimit },
        { signal }
      ),
    enabled:
      isAuthenticated &&
      Boolean(userId) &&
      Boolean(cleanId) &&
      (options.enabled ?? true),
    staleTime: options.staleTime ?? 30 * 1000,
    retry: shouldRetryVersionList,
    refetchOnWindowFocus: false,
  })
}

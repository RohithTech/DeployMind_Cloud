import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { getProjectById } from '@/services/project.service'

const shouldRetryProjectDetail = (failureCount, error) => {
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
 * Authenticated TanStack Query hook for fetching a single project by ID.
 * Query key is strictly scoped to user.id and projectId.
 */
export const useProject = (projectId, options = {}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null
  const cleanId =
    typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null

  return useQuery({
    queryKey: ['projects', userId, 'detail', cleanId],
    queryFn: ({ signal }) => getProjectById(cleanId, { signal }),
    enabled:
      isAuthenticated &&
      Boolean(userId) &&
      Boolean(cleanId) &&
      (options.enabled ?? true),
    staleTime: options.staleTime ?? 30 * 1000,
    retry: shouldRetryProjectDetail,
    refetchOnWindowFocus: false,
  })
}

import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { getProjects } from '@/services/project.service'

const buildStableQueryParams = (params = {}) => ({
  page: Number.isInteger(params.page) && params.page >= 1 ? params.page : 1,
  limit: Number.isInteger(params.limit) && params.limit >= 1 ? params.limit : 20,
  ...(typeof params.search === 'string' && params.search.trim()
    ? { search: params.search.trim() }
    : {}),
  ...(typeof params.framework === 'string' && params.framework.trim()
    ? { framework: params.framework.trim() }
    : {}),
  ...(typeof params.status === 'string' && params.status.trim()
    ? { status: params.status.trim().toLowerCase() }
    : {}),
  ...(typeof params.archived === 'boolean' ? { archived: params.archived } : {}),
  ...(typeof params.pinFirst === 'boolean' ? { pinFirst: params.pinFirst } : {}),
  sortBy:
    typeof params.sortBy === 'string' && params.sortBy.trim()
      ? params.sortBy.trim()
      : 'createdAt',
  sortOrder:
    typeof params.sortOrder === 'string' && params.sortOrder.trim()
      ? params.sortOrder.trim().toLowerCase()
      : 'desc',
})

const shouldRetryProjectQuery = (failureCount, error) => {
  if (failureCount >= 1) return false
  if (!error || error.canceled) return false

  const status = error.status
  // Never retry auth, permission, validation, or invalid-response errors.
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false
  }
  if (error.code === 'INVALID_RESPONSE') {
    return false
  }

  return status === 0 || status >= 500
}

/**
 * Authenticated TanStack Query hook for listing the current user's projects.
 * Scopes query keys by user.id so cached project data never leaks across users.
 */
export const useProjects = (params = {}, options = {}) => {
  const { user, isAuthenticated } = useAuth()
  const stableParams = buildStableQueryParams(params)
  const userId = user?.id ?? null

  return useQuery({
    queryKey: ['projects', userId, stableParams],
    queryFn: ({ signal }) => getProjects(stableParams, { signal }),
    enabled:
      isAuthenticated && Boolean(userId) && (options.enabled ?? true),
    staleTime: options.staleTime ?? 30 * 1000,
    retry: shouldRetryProjectQuery,
    refetchOnWindowFocus: false,
  })
}

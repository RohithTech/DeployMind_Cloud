import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { getProjectVersionByNumber } from '@/services/project.service'

const shouldRetryVersionDetail = (failureCount, error) => {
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
 * Authenticated TanStack Query hook for fetching a single project version record.
 * Query key is strictly scoped to user.id, projectId, and versionNumber.
 */
export const useProjectVersion = (projectId, versionNumber, options = {}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null
  const cleanId =
    typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null
  const parsedVersion = Number(versionNumber)
  const hasValidVersion = Number.isInteger(parsedVersion) && parsedVersion >= 1

  return useQuery({
    queryKey: ['project-version', userId, cleanId, parsedVersion],
    queryFn: ({ signal }) =>
      getProjectVersionByNumber(cleanId, parsedVersion, { signal }),
    enabled:
      isAuthenticated &&
      Boolean(userId) &&
      Boolean(cleanId) &&
      hasValidVersion &&
      (options.enabled ?? true),
    staleTime: options.staleTime ?? 60 * 1000,
    retry: shouldRetryVersionDetail,
    refetchOnWindowFocus: false,
  })
}

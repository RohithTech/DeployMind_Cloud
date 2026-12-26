import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import {
  getDeploymentLogs,
  isValidDeploymentId,
} from '@/services/deployment.service'

const LOG_POLL_INTERVAL_MS = 4000
const MIN_BACKOFF_MS = 5000
const MAX_BACKOFF_MS = 60000
const MAX_RETAINED_LOGS = 2000

const createEmptyBucket = () => ({
  logs: [],
  seenIds: new Set(),
  lastSequence: 0,
  finalFetchCompleted: false,
})

const mergeLogsIntoBucket = (bucket, incoming) => {
  for (const item of incoming.logs) {
    const key = item.id || `seq-${item.sequence}`
    if (bucket.seenIds.has(key)) continue
    bucket.seenIds.add(key)
    bucket.logs.push(item)
  }

  bucket.logs.sort((a, b) => {
    if (a.sequence !== b.sequence) return a.sequence - b.sequence
    const ta = a.timestamp || ''
    const tb = b.timestamp || ''
    return ta.localeCompare(tb)
  })

  if (bucket.logs.length > MAX_RETAINED_LOGS) {
    const dropCount = bucket.logs.length - MAX_RETAINED_LOGS
    const dropped = bucket.logs.splice(0, dropCount)
    for (const d of dropped) {
      bucket.seenIds.delete(d.id || `seq-${d.sequence}`)
    }
  }

  if (incoming.lastSequence > bucket.lastSequence) {
    bucket.lastSequence = incoming.lastSequence
  }

  return {
    logs: [...bucket.logs],
    lastSequence: bucket.lastSequence,
  }
}

/**
 * Incrementally polls async deployment logs via
 * GET /api/deployments/:deploymentId/logs?afterSequence=N.
 * - Scoped by authenticated userId and deploymentId.
 * - Deduplicates & orders chronologically by sequence.
 * - Performs one final synchronization fetch after terminal status, then stops.
 * - Never marks deployment failed when log fetching fails.
 */
export const useDeploymentLogs = ({
  deploymentId,
  isTerminal = false,
  enabled = true,
}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null
  const bucketsRef = useRef(new Map())

  const sessionKey =
    userId && isValidDeploymentId(deploymentId)
      ? `${userId}:${deploymentId.trim()}`
      : null

  const getBucket = (key) => {
    if (!bucketsRef.current.has(key)) {
      bucketsRef.current.set(key, createEmptyBucket())
    }
    return bucketsRef.current.get(key)
  }

  const canPoll = Boolean(enabled && isAuthenticated && sessionKey)

  return useQuery({
    queryKey: ['deployment-logs', userId, deploymentId ?? null],
    queryFn: async ({ signal }) => {
      const bucket = getBucket(sessionKey)
      const delta = await getDeploymentLogs(deploymentId, {
        afterSequence: bucket.lastSequence,
        limit: 100,
        signal,
      })

      const merged = mergeLogsIntoBucket(bucket, delta)
      if (isTerminal) {
        bucket.finalFetchCompleted = true
      }
      return merged
    },
    enabled: canPoll,
    refetchInterval: (query) => {
      if (!sessionKey) return false
      const bucket = getBucket(sessionKey)
      if (isTerminal && bucket.finalFetchCompleted) {
        return false
      }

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

      return LOG_POLL_INTERVAL_MS
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: !isTerminal,
    retry: false,
    staleTime: 0,
  })
}

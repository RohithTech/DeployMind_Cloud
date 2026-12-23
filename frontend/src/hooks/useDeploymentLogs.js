import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import {
  getCloudflareDeploymentLogs,
  getRenderDeploymentLogs,
} from '@/services/deployment.service'

const LOG_POLL_INTERVAL_MS = 4000
const MIN_BACKOFF_MS = 5000
const MAX_BACKOFF_MS = 60000
const MAX_RETAINED_LOGS = 2000

const createEmptyBucket = () => ({
  logs: [],
  seenIds: new Set(),
  lastSequence: 0,
  lastTimestamp: null,
  logsAvailable: null,
  logsNote: null,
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
  if (incoming.lastTimestamp) {
    bucket.lastTimestamp = incoming.lastTimestamp
  }
  if (typeof incoming.logsAvailable === 'boolean') {
    bucket.logsAvailable = incoming.logsAvailable
  }
  if (incoming.logsNote !== undefined) {
    bucket.logsNote = incoming.logsNote
  }

  return {
    logs: [...bucket.logs],
    lastSequence: bucket.lastSequence,
    lastTimestamp: bucket.lastTimestamp,
    logsAvailable: bucket.logsAvailable,
    logsNote: bucket.logsNote,
  }
}

/**
 * Incrementally polls Render or Cloudflare Pages deployment logs via afterSequence.
 * - Scoped by userId, projectId, provider, targetId, and deployId.
 * - Deduplicates & orders chronologically; caps retained entries at MAX_RETAINED_LOGS.
 * - Fetches one final batch after deployment becomes terminal, then stops polling.
 * - Never marks deployment failed when log retrieval errors.
 */
export const useDeploymentLogs = ({
  projectId,
  provider,
  targetId,
  deployId,
  isTerminal = false,
  enabled = true,
}) => {
  const { user, isAuthenticated } = useAuth()
  const userId = user?.id ?? null
  const bucketsRef = useRef(new Map())

  const sessionKey =
    userId && projectId && provider && targetId && deployId
      ? `${userId}:${projectId}:${provider}:${targetId}:${deployId}`
      : null

  const getBucket = (key) => {
    if (!bucketsRef.current.has(key)) {
      bucketsRef.current.set(key, createEmptyBucket())
    }
    return bucketsRef.current.get(key)
  }

  const canPoll = Boolean(
    enabled &&
      isAuthenticated &&
      sessionKey &&
      (provider === 'render' || provider === 'cloudflare')
  )

  return useQuery({
    queryKey: [
      'deployment-logs',
      userId,
      projectId ?? null,
      provider ?? null,
      targetId ?? null,
      deployId ?? null,
    ],
    queryFn: async ({ signal }) => {
      const bucket = getBucket(sessionKey)
      const delta =
        provider === 'render'
          ? await getRenderDeploymentLogs(targetId, deployId, {
              afterSequence: bucket.lastSequence,
              signal,
            })
          : await getCloudflareDeploymentLogs(targetId, deployId, {
              afterSequence: bucket.lastSequence,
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

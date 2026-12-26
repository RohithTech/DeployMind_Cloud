import { isCancel } from 'axios'
import api from '@/services/api'
import { getSafeHttpUrl } from '@/utils/projectFormat'

const DEPLOY_SUBMIT_TIMEOUT_MS = 30000
const STATUS_POLL_TIMEOUT_MS = 20000
const LOGS_POLL_TIMEOUT_MS = 20000
const LIST_TIMEOUT_MS = 20000

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/

export const isValidDeploymentId = (id) =>
  typeof id === 'string' && OBJECT_ID_REGEX.test(id.trim())

/**
 * Redacts potential secrets, JWTs, API keys, and absolute filesystem paths
 * before displaying, copying, or downloading log or error text.
 */
export const sanitizeLogText = (raw) => {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[TOKEN]')
    .replace(
      /\b(?:gh[pousr]_|github_pat_|rnd_|cfut_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g,
      '[REDACTED]'
    )
    .replace(
      /([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)[^\s,;]+/gi,
      '$1[REDACTED]'
    )
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[path]')
    .replace(/\/(?:Users|home|var|tmp|opt|app|etc)\/[^\s"'<>]+/g, '[path]')
}

const sanitizeMessage = (raw) => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 320) return null
  return sanitizeLogText(trimmed)
}

const DEPLOY_ERROR_MESSAGES = {
  INVALID_PROJECT_ID: 'A valid project ID is required to start a deployment.',
  INVALID_DEPLOYMENT_ID: 'The deployment identifier is invalid.',
  PROJECT_NOT_FOUND: 'This project could not be found.',
  PROJECT_ACCESS_DENIED: 'You do not have permission to deploy this project.',
  PROJECT_NOT_DEPLOYABLE: 'This project is not currently eligible for deployment.',
  MISSING_GITHUB_METADATA:
    'This project does not have complete GitHub repository metadata. Complete project upload first.',
  MISSING_COMMIT_SHA:
    'A verified source commit SHA is required before deploying.',
  MISSING_FRAMEWORK_METADATA:
    'Project framework metadata is missing. Re-analyze or reconcile the project before deploying.',
  UNSUPPORTED_PROVIDER: 'The selected cloud provider is not supported.',
  UNSUPPORTED_PROVIDER_FRAMEWORK:
    'This framework is not supported by the selected cloud provider.',
  PROVIDER_ADAPTER_NOT_IMPLEMENTED:
    'Asynchronous deployment is not enabled for this provider yet.',
  MISSING_BUILD_CONFIGURATION:
    'Required build configuration is missing for this framework.',
  MISSING_OUTPUT_DIR:
    'A valid output directory is required before deploying this project.',
  INVALID_OUTPUT_DIR:
    'The selected provider requires a non-root output directory for this framework.',
  DUPLICATE_ACTIVE_DEPLOYMENT:
    'An active deployment already exists for this project and provider.',
  DEPLOYMENT_QUEUE_UNAVAILABLE:
    'The background deployment queue is currently unavailable. Please try again shortly.',
  DEPLOYMENT_ENQUEUE_FAILED:
    'The deployment record was reserved, but queue submission failed. Reconciliation is required before retrying.',
  DEPLOYMENT_NOT_FOUND: 'The requested deployment could not be found.',
  PROJECT_VERSION_NOT_FOUND:
    'The selected project version was not found for this project.',
}

/**
 * Normalizes backend async deployment statuses from `Deployment` model:
 * pending_enqueue | queued | preparing | deploying | building | live | failed | cancelled | recovery_required
 *
 * Visual stageIndex maps strictly to real backend states:
 *   0 = Queued (pending_enqueue, queued)
 *   1 = Preparing deployment (preparing)
 *   2 = Provider build (building)
 *   3 = Finalizing (deploying)
 *   4 = Live (live)
 *  -1 = Non-linear / terminal failure / unknown
 */
export const normalizeDeploymentStatus = (status) => {
  const key = typeof status === 'string' ? status.trim().toLowerCase() : 'unknown'

  switch (key) {
    case 'pending_enqueue':
      return {
        statusCode: key,
        category: 'queued',
        label: 'Queueing',
        stageIndex: 0,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'queued':
      return {
        statusCode: key,
        category: 'queued',
        label: 'Queued',
        stageIndex: 0,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'preparing':
      return {
        statusCode: key,
        category: 'preparing',
        label: 'Preparing',
        stageIndex: 1,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'building':
      return {
        statusCode: key,
        category: 'building',
        label: 'Building',
        stageIndex: 2,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'deploying':
      return {
        statusCode: key,
        category: 'deploying',
        label: 'Finalizing',
        stageIndex: 3,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'live':
      return {
        statusCode: key,
        category: 'succeeded',
        label: 'Live',
        stageIndex: 4,
        isTerminal: true,
        isSuccess: true,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'recovery_required':
      return {
        statusCode: key,
        category: 'recovery',
        label: 'Recovery required',
        stageIndex: -1,
        isTerminal: false,
        isSuccess: false,
        isFailure: true,
        isCancelled: false,
        isRecoveryRequired: true,
      }
    case 'failed':
      return {
        statusCode: key,
        category: 'failed',
        label: 'Failed',
        stageIndex: -1,
        isTerminal: true,
        isSuccess: false,
        isFailure: true,
        isCancelled: false,
        isRecoveryRequired: false,
      }
    case 'cancelled':
    case 'canceled':
      return {
        statusCode: key,
        category: 'cancelled',
        label: 'Cancelled',
        stageIndex: -1,
        isTerminal: true,
        isSuccess: false,
        isFailure: false,
        isCancelled: true,
        isRecoveryRequired: false,
      }
    default:
      return {
        statusCode: key || 'unknown',
        category: 'unknown',
        label: 'Unknown',
        stageIndex: -1,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
        isRecoveryRequired: false,
      }
  }
}

export const normalizeDeploymentError = (error, { isSubmission = false } = {}) => {
  if (isCancel(error) || error?.code === 'ERR_CANCELED') {
    return {
      isNormalizedDeploymentError: true,
      canceled: true,
      status: 0,
      code: 'REQUEST_CANCELED',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: 'Request was canceled.',
    }
  }

  if (error?.isNormalizedDeploymentError) {
    return error
  }

  const response = error?.response
  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 0,
        code: 'REQUEST_TIMEOUT',
        uncertainOutcome: isSubmission,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: isSubmission
          ? 'The deployment request timed out. Check your deployment history before submitting another request.'
          : 'Status check timed out. Monitoring will retry automatically.',
      }
    }

    return {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      uncertainOutcome: isSubmission,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: isSubmission
        ? 'Connection was interrupted while submitting deployment. Check your deployment history before submitting again.'
        : 'Unable to reach the server to check deployment status.',
    }
  }

  const status = response.status || 500
  const data = response.data || {}
  const backendCode = typeof data.code === 'string' ? data.code : null

  const headerRetryAfter = response.headers?.['retry-after']
  const parsedHeaderRetry = headerRetryAfter ? Number(headerRetryAfter) : NaN
  const bodyRetry =
    typeof data.details?.retryAfterSeconds === 'number'
      ? data.details.retryAfterSeconds
      : NaN
  const retryAfterSeconds = Number.isFinite(bodyRetry)
    ? bodyRetry
    : Number.isFinite(parsedHeaderRetry)
      ? parsedHeaderRetry
      : null

  const existingDeploymentId =
    typeof data.details?.existingDeploymentId === 'string' &&
    isValidDeploymentId(data.details.existingDeploymentId)
      ? data.details.existingDeploymentId.trim()
      : null
  const existingStatus =
    typeof data.details?.existingStatus === 'string'
      ? data.details.existingStatus.trim()
      : null

  if (status === 401) {
    return {
      isNormalizedDeploymentError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: 'Your session is no longer active. Please sign in again.',
    }
  }

  if (status === 403) {
    return {
      isNormalizedDeploymentError: true,
      canceled: false,
      status,
      code: backendCode || 'ACCESS_DENIED',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message:
        (backendCode && DEPLOY_ERROR_MESSAGES[backendCode]) ||
        'You do not have permission to deploy or view this resource.',
    }
  }

  const mappedMessage = backendCode ? DEPLOY_ERROR_MESSAGES[backendCode] : null
  const safeBackendMessage = sanitizeMessage(data.message || data.error)

  return {
    isNormalizedDeploymentError: true,
    canceled: false,
    status,
    code: backendCode || 'DEPLOYMENT_FAILED',
    uncertainOutcome:
      isSubmission && status >= 500 && backendCode !== 'DEPLOYMENT_QUEUE_UNAVAILABLE',
    retryAfterSeconds,
    existingDeploymentId,
    existingStatus,
    deploymentId:
      typeof data.details?.deploymentId === 'string'
        ? data.details.deploymentId
        : null,
    message:
      safeBackendMessage ||
      mappedMessage ||
      'Unable to complete the deployment request. Please try again.',
  }
}

const normalizeAsyncDeployment = (raw) => {
  if (!raw || typeof raw !== 'object') return null
  const deploymentId =
    typeof raw.deploymentId === 'string' && raw.deploymentId.trim()
      ? raw.deploymentId.trim()
      : null
  if (!deploymentId) return null

  return {
    deploymentId,
    projectId: raw.projectId ? String(raw.projectId) : null,
    versionId: raw.versionId ? String(raw.versionId) : null,
    versionNumber:
      typeof raw.versionNumber === 'number' && Number.isFinite(raw.versionNumber)
        ? raw.versionNumber
        : null,
    provider: typeof raw.provider === 'string' ? raw.provider : null,
    commitSha: typeof raw.commitSha === 'string' ? raw.commitSha : null,
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    providerStatus: typeof raw.providerStatus === 'string' ? raw.providerStatus : null,
    queueState: typeof raw.queueState === 'string' ? raw.queueState : 'none',
    jobId: typeof raw.jobId === 'string' ? raw.jobId : null,
    providerServiceId:
      typeof raw.providerServiceId === 'string' ? raw.providerServiceId : null,
    providerDeploymentId:
      typeof raw.providerDeploymentId === 'string' ? raw.providerDeploymentId : null,
    liveUrl: getSafeHttpUrl(raw.liveUrl),
    processingStage:
      typeof raw.processingStage === 'string' ? raw.processingStage : null,
    attemptCount:
      typeof raw.attemptCount === 'number' && Number.isFinite(raw.attemptCount)
        ? raw.attemptCount
        : 0,
    errorCode: typeof raw.errorCode === 'string' ? raw.errorCode : null,
    lastError: sanitizeMessage(raw.lastError),
    recoveryRequired: Boolean(raw.recoveryRequired),
    durationMs:
      typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs)
        ? raw.durationMs
        : null,
    timings: raw.timings && typeof raw.timings === 'object' ? raw.timings : null,
    queuedAt: raw.queuedAt || null,
    startedAt: raw.startedAt || null,
    completedAt: raw.completedAt || null,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  }
}

/**
 * Submits a new asynchronous cloud deployment via POST /api/deployments.
 * Sends ONLY the trusted contract fields accepted by the backend:
 * { projectId, provider, versionId? }
 * Expects HTTP 202 Accepted — never treats acceptance as live success.
 */
export const submitAsyncDeployment = async (
  { projectId, provider, versionId = null },
  options = {}
) => {
  if (!projectId || !isValidDeploymentId(String(projectId))) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_PROJECT_ID,
    }
  }

  const normalizedProvider =
    typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  if (normalizedProvider !== 'render' && normalizedProvider !== 'cloudflare') {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'UNSUPPORTED_PROVIDER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: DEPLOY_ERROR_MESSAGES.UNSUPPORTED_PROVIDER,
    }
  }

  const payload = {
    projectId: String(projectId).trim(),
    provider: normalizedProvider,
  }
  if (typeof versionId === 'string' && versionId.trim()) {
    payload.versionId = versionId.trim()
  }

  try {
    const response = await api.post('/deployments', payload, {
      signal: options.signal,
      timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
    })

    const data = response?.data
    const normalized = normalizeAsyncDeployment(data?.deployment)
    if (!data || data.success !== true || !normalized) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: true,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: 'Server did not return a valid deployment identifier.',
      }
    }

    return normalized
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

/**
 * Lists paginated deployments owned by the authenticated user via GET /api/deployments.
 */
export const listDeployments = async (
  { page = 1, limit = 20, projectId = null, provider = null, status = null } = {},
  { signal } = {}
) => {
  const params = {
    page: Math.max(1, Number.parseInt(page, 10) || 1),
    limit: Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 20)),
  }
  if (typeof projectId === 'string' && isValidDeploymentId(projectId)) {
    params.projectId = projectId.trim()
  }
  if (provider === 'render' || provider === 'cloudflare') {
    params.provider = provider
  }
  if (typeof status === 'string' && status.trim()) {
    params.status = status.trim().toLowerCase()
  }

  try {
    const response = await api.get('/deployments', {
      params,
      signal,
      timeout: LIST_TIMEOUT_MS,
    })

    const data = response?.data
    if (!data || data.success !== true || !Array.isArray(data.deployments)) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: 'Received an unexpected deployments list response.',
      }
    }

    return {
      deployments: data.deployments.map(normalizeAsyncDeployment).filter(Boolean),
      pagination: {
        page: data.pagination?.page ?? params.page,
        limit: data.pagination?.limit ?? params.limit,
        total: data.pagination?.total ?? 0,
        totalPages: data.pagination?.totalPages ?? 0,
      },
    }
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

/**
 * Fetches one deployment status record via GET /api/deployments/:deploymentId.
 */
export const getDeploymentById = async (deploymentId, { signal } = {}) => {
  if (!isValidDeploymentId(deploymentId)) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_ID,
    }
  }

  try {
    const response = await api.get(
      `/deployments/${encodeURIComponent(deploymentId.trim())}`,
      { signal, timeout: STATUS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    const normalized = normalizeAsyncDeployment(data?.deployment)
    if (!data || data.success !== true || !normalized) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: 'Received an unexpected deployment status response.',
      }
    }

    return normalized
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

const normalizeLogEntry = (entry, fallbackIndex = 0) => {
  if (!entry || typeof entry !== 'object') return null

  const sequence =
    typeof entry.sequence === 'number' && Number.isFinite(entry.sequence)
      ? entry.sequence
      : fallbackIndex

  const rawLevel =
    typeof entry.level === 'string' ? entry.level.trim().toLowerCase() : 'info'

  let level = 'info'
  if (rawLevel === 'error') {
    level = 'error'
  } else if (rawLevel === 'warn' || rawLevel === 'warning') {
    level = 'warning'
  } else if (rawLevel === 'success') {
    level = 'success'
  }

  const rawMessage =
    typeof entry.message === 'string' && entry.message.trim()
      ? entry.message.trim()
      : ''
  if (!rawMessage) return null

  return {
    id:
      typeof entry._id === 'string' && entry._id.trim()
        ? entry._id.trim()
        : `seq-${sequence}`,
    sequence,
    timestamp:
      typeof entry.timestamp === 'string' && entry.timestamp.trim()
        ? entry.timestamp.trim()
        : entry.createdAt || null,
    level,
    stage: typeof entry.stage === 'string' ? entry.stage : null,
    source:
      entry.provider === 'render' || entry.provider === 'cloudflare'
        ? entry.provider
        : 'deploymind',
    tag:
      typeof entry.stage === 'string' && entry.stage.trim()
        ? entry.stage.trim().toUpperCase()
        : level.toUpperCase(),
    message: sanitizeLogText(rawMessage),
  }
}

/**
 * Fetches incremental deployment logs via
 * GET /api/deployments/:deploymentId/logs?afterSequence=N&limit=M
 */
export const getDeploymentLogs = async (
  deploymentId,
  { afterSequence = 0, limit = 100, signal } = {}
) => {
  if (!isValidDeploymentId(deploymentId)) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_ID,
    }
  }

  const safeAfter = Math.max(0, Number.parseInt(afterSequence, 10) || 0)
  const params = {
    afterSequence: safeAfter,
    limit: Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 100)),
  }

  try {
    const response = await api.get(
      `/deployments/${encodeURIComponent(deploymentId.trim())}/logs`,
      { params, signal, timeout: LOGS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true || !Array.isArray(data.logs)) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: 'Received an unexpected deployment logs response.',
      }
    }

    const logs = data.logs
      .map((entry, idx) => normalizeLogEntry(entry, safeAfter + idx + 1))
      .filter(Boolean)

    return {
      deploymentId: data.deploymentId || deploymentId,
      count: logs.length,
      lastSequence:
        typeof data.lastSequence === 'number' && Number.isFinite(data.lastSequence)
          ? data.lastSequence
          : logs.length > 0
            ? logs[logs.length - 1].sequence
            : safeAfter,
      logs,
    }
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

/**
 * Fetches structured rule-based deployment errors via
 * GET /api/deployments/:deploymentId/errors
 */
export const getDeploymentErrors = async (deploymentId, { signal } = {}) => {
  if (!isValidDeploymentId(deploymentId)) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      existingDeploymentId: null,
      existingStatus: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_ID,
    }
  }

  try {
    const response = await api.get(
      `/deployments/${encodeURIComponent(deploymentId.trim())}/errors`,
      { signal, timeout: STATUS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true || !Array.isArray(data.errors)) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        existingDeploymentId: null,
        existingStatus: null,
        message: 'Received an unexpected deployment errors response.',
      }
    }

    return {
      deploymentId: data.deploymentId || deploymentId,
      count: data.count ?? data.errors.length,
      errors: data.errors.map((err) => ({
        id: err._id ? String(err._id) : `${err.errorCode}-${err.stage || 'err'}`,
        errorCode: err.errorCode || 'DEPLOYMENT_ERROR',
        category: err.category || 'worker_execution',
        stage: err.stage || null,
        message: sanitizeLogText(err.message || 'Deployment error occurred.'),
        retryable: Boolean(err.retryable),
        suggestedAction: err.suggestedAction
          ? sanitizeLogText(err.suggestedAction)
          : null,
        resolved: Boolean(err.resolved),
        createdAt: err.createdAt || null,
      })),
    }
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

import { isCancel } from 'axios'
import api from '@/services/api'
import { getSafeHttpUrl } from '@/utils/projectFormat'

const DEPLOY_SUBMIT_TIMEOUT_MS = 60000
const STATUS_POLL_TIMEOUT_MS = 25000
const LOGS_POLL_TIMEOUT_MS = 25000

/**
 * Redacts potential secrets, JWTs, API keys, and absolute filesystem paths
 * before displaying, copying, or downloading log text.
 */
export const sanitizeLogText = (raw) => {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[TOKEN]')
    .replace(
      /\b(?:gh[pousr]_|github_pat_|rnd_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g,
      '[REDACTED]'
    )
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[path]')
    .replace(/\/(?:Users|home|var|tmp|opt|app|etc)\/[^\s"'<>]+/g, '[path]')
}

const DEPLOY_ERROR_MESSAGES = {
  UNSUPPORTED_FRAMEWORK:
    'This framework is not supported by the selected hosting provider adapter.',
  MISSING_GITHUB_METADATA:
    'This project does not have a linked GitHub repository. Complete project upload first.',
  INCOMPLETE_SOURCE_UPLOAD:
    'Source code upload is incomplete for this project. Complete upload before deploying.',
  PROJECT_ARCHIVED:
    'Archived projects cannot be deployed. Restore the project first.',
  REPOSITORY_NOT_ACCESSIBLE:
    'The linked GitHub repository could not be accessed. Verify repository existence and provider authorization; visibility will not be changed automatically.',
  REPOSITORY_IDENTITY_MISMATCH:
    'Stored GitHub repository identity does not match the remote repository.',
  MISSING_BUILD_CONFIGURATION:
    'Required build configuration (framework, build command, or output directory) is missing.',
  INVALID_BUILD_CONFIGURATION:
    'Stored build configuration contains invalid or unsafe values.',
  UNTRUSTED_DEPLOYMENT_FIELD:
    'Deployment request rejected unexpected client-supplied fields.',
  DUPLICATE_DEPLOYMENT_REQUEST:
    'A deployment for this project is already in progress. Check its status instead of submitting again.',
  MISSING_RENDER_CREDENTIALS:
    'Render provider credentials are not configured on the backend server.',
  MISSING_RENDER_OWNER_ID:
    'Render workspace owner ID is not configured on the backend server.',
  MISSING_RENDER_ENVIRONMENT_ID:
    'Render environment ID is not configured on the backend server.',
  INVALID_RENDER_CREDENTIALS:
    'Render authentication failed on the backend. Check the configured API key.',
  RENDER_RATE_LIMIT_EXCEEDED:
    'Render API rate limit exceeded. Please wait before checking status again.',
  RENDER_PLAN_LIMITATION:
    'Render account plan or usage limitation prevented deployment.',
  RENDER_PERMISSION_DENIED:
    'Render rejected the request due to insufficient permissions.',
  RENDER_RESOURCE_NOT_FOUND:
    'The Render service or deployment could not be found.',
  RENDER_TIMEOUT_ERROR:
    'Communication with Render timed out. Check existing status before retrying.',
  RENDER_NETWORK_ERROR:
    'Network error communicating with Render. Please try again shortly.',
  MISSING_CLOUDFLARE_CREDENTIALS:
    'Cloudflare Pages credentials are not configured on the backend server.',
  INVALID_CLOUDFLARE_CREDENTIALS:
    'Cloudflare authentication failed on the backend. Check the configured API token.',
  CLOUDFLARE_GITHUB_AUTH_ERROR:
    'Cloudflare Pages could not access the GitHub repository. Verify that the Cloudflare GitHub App is installed and authorized.',
  CLOUDFLARE_RATE_LIMIT_EXCEEDED:
    'Cloudflare API rate limit exceeded. Please wait before checking status again.',
  CLOUDFLARE_PERMISSION_DENIED:
    'Cloudflare rejected the request due to insufficient permissions.',
  CLOUDFLARE_RESOURCE_NOT_FOUND:
    'The Cloudflare Pages project or deployment could not be found.',
  CLOUDFLARE_TIMEOUT_ERROR:
    'Communication with Cloudflare timed out. Check existing status before retrying.',
  CLOUDFLARE_NETWORK_ERROR:
    'Network error communicating with Cloudflare. Please try again shortly.',
  INVALID_DEPLOYMENT_IDENTIFIER:
    'Deployment tracking identifiers are missing or invalid.',
  MISSING_DEPLOYMENT_IDENTIFIERS:
    'The server did not return valid deployment tracking identifiers.',
  RATE_LIMIT_EXCEEDED:
    'Rate limit exceeded. Please wait a moment before checking status again.',
}

const sanitizeMessage = (raw) => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 260) return null
  return trimmed
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[path]')
    .replace(/\/(?:Users|home|var|tmp|opt|app|etc)\/[^\s"'<>]+/g, '[path]')
}

/**
 * Normalizes backend Render and Cloudflare deployment statuses without ever
 * misclassifying HTTP 202, presence of liveUrl, or unknown statuses as live.
 */
export const normalizeDeploymentStatus = (status) => {
  const key = typeof status === 'string' ? status.trim().toLowerCase() : 'unknown'

  switch (key) {
    case 'created':
    case 'submitted':
      return {
        statusCode: key,
        category: 'submitted',
        label: 'Submitted',
        stageIndex: 0,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
      }
    case 'queued':
      return {
        statusCode: key,
        category: 'queued',
        label: 'Queued',
        stageIndex: 1,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
      }
    case 'building':
    case 'build_in_progress':
      return {
        statusCode: key,
        category: 'building',
        label: 'Building',
        stageIndex: 2,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
      }
    case 'deploying':
    case 'pre_deploy_in_progress':
    case 'update_in_progress':
      return {
        statusCode: key,
        category: 'deploying',
        label: 'Deploying',
        stageIndex: 3,
        isTerminal: false,
        isSuccess: false,
        isFailure: false,
        isCancelled: false,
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
      }
    case 'build_failed':
      return {
        statusCode: key,
        category: 'failed',
        label: 'Build failed',
        stageIndex: 2,
        isTerminal: true,
        isSuccess: false,
        isFailure: true,
        isCancelled: false,
      }
    case 'deployment_failed':
    case 'pre_deploy_failed':
    case 'update_failed':
    case 'failed':
      return {
        statusCode: key,
        category: 'failed',
        label: 'Deployment failed',
        stageIndex: 3,
        isTerminal: true,
        isSuccess: false,
        isFailure: true,
        isCancelled: false,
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
      }
    case 'deactivated':
      return {
        statusCode: key,
        category: 'failed',
        label: 'Deactivated',
        stageIndex: -1,
        isTerminal: true,
        isSuccess: false,
        isFailure: true,
        isCancelled: false,
      }
    case 'skipped':
      return {
        statusCode: key,
        category: 'cancelled',
        label: 'Skipped',
        stageIndex: -1,
        isTerminal: true,
        isSuccess: false,
        isFailure: false,
        isCancelled: true,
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
        message: isSubmission
          ? 'The deployment request timed out. The hosting provider may have accepted the request — do not submit another deployment until you check your project status.'
          : 'Status check timed out. Monitoring can be retried safely.',
      }
    }

    return {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      uncertainOutcome: isSubmission,
      retryAfterSeconds: null,
      message: isSubmission
        ? 'Connection was interrupted while submitting deployment. The provider may have already received it — avoid re-submitting blindly.'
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

  if (status === 401) {
    return {
      isNormalizedDeploymentError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      uncertainOutcome: false,
      retryAfterSeconds: null,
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
      message:
        (backendCode && DEPLOY_ERROR_MESSAGES[backendCode]) ||
        'You do not have permission to deploy or view this project.',
    }
  }

  const mappedMessage = backendCode ? DEPLOY_ERROR_MESSAGES[backendCode] : null
  const safeBackendMessage = sanitizeMessage(data.message || data.error)

  // Extract only safe non-secret tracking identifiers if backend preserved a service/project
  const safeIdentifiers = {
    serviceId: typeof data.serviceId === 'string' ? data.serviceId : null,
    cloudflareProjectName:
      typeof data.cloudflareProjectName === 'string'
        ? data.cloudflareProjectName
        : null,
    deployId: typeof data.deployId === 'string' ? data.deployId : null,
    servicePreserved: Boolean(data.servicePreserved || data.cloudflareProjectPreserved),
    liveUrl: getSafeHttpUrl(data.liveUrl),
    status: typeof data.status === 'string' ? data.status : null,
    rawStatus: typeof data.rawStatus === 'string' ? data.rawStatus : null,
    // Kept strictly in memory for authorized retry; never rendered, logged, or persisted
    retryToken:
      typeof data.retryToken === 'string' && data.retryToken.trim()
        ? data.retryToken.trim()
        : null,
  }

  return {
    isNormalizedDeploymentError: true,
    canceled: false,
    status,
    code: backendCode || 'DEPLOYMENT_FAILED',
    uncertainOutcome: isSubmission && status >= 500 && !safeIdentifiers.deployId,
    retryAfterSeconds,
    message:
      mappedMessage ||
      safeBackendMessage ||
      'Unable to complete the deployment request. Please try again.',
    ...safeIdentifiers,
  }
}

const normalizeDeployResponse = (data, provider) => {
  const targetId =
    provider === 'render'
      ? typeof data.serviceId === 'string' && data.serviceId.trim()
        ? data.serviceId.trim()
        : null
      : typeof data.cloudflareProjectName === 'string' &&
          data.cloudflareProjectName.trim()
        ? data.cloudflareProjectName.trim()
        : null

  const deployId =
    typeof data.deployId === 'string' && data.deployId.trim()
      ? data.deployId.trim()
      : null

  if (!targetId || !deployId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 502,
      code: 'MISSING_DEPLOYMENT_IDENTIFIERS',
      uncertainOutcome: true,
      retryAfterSeconds: null,
      message: DEPLOY_ERROR_MESSAGES.MISSING_DEPLOYMENT_IDENTIFIERS,
    }
  }

  return {
    provider,
    projectId: data.projectId ? String(data.projectId) : null,
    projectName: typeof data.projectName === 'string' ? data.projectName : null,
    framework: typeof data.framework === 'string' ? data.framework : null,
    targetId,
    serviceId: provider === 'render' ? targetId : null,
    cloudflareProjectName: provider === 'cloudflare' ? targetId : null,
    deployId,
    status: typeof data.status === 'string' ? data.status : 'unknown',
    rawStatus: typeof data.rawStatus === 'string' ? data.rawStatus : null,
    liveUrl: getSafeHttpUrl(data.liveUrl),
    deploymentUrl: getSafeHttpUrl(data.deploymentUrl),
    githubRepoUrl: getSafeHttpUrl(data.githubRepoUrl || data.repositoryUrl),
    error: sanitizeMessage(data.error),
    durationMs:
      typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
        ? data.durationMs
        : null,
    reused: Boolean(data.reusedService || data.reusedProject),
    // Kept strictly in memory for authorized retry; never rendered, logged, or persisted
    retryToken:
      typeof data.retryToken === 'string' && data.retryToken.trim()
        ? data.retryToken.trim()
        : null,
  }
}

/**
 * Triggers Render Static Site deployment via POST /api/projects/render/deploy.
 * Sends strictly { projectId } — never uploads ZIPs or client-supplied repo fields.
 */
export const deployToRender = async (projectId, options = {}) => {
  if (!projectId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'MISSING_PROJECT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'A valid project ID is required to deploy to Render.',
    }
  }

  try {
    const response = await api.post(
      '/projects/render/deploy',
      { projectId: String(projectId).trim() },
      {
        signal: options.signal,
        timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
      }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'DEPLOYMENT_FAILED',
        uncertainOutcome: !data?.deployId,
        retryAfterSeconds: null,
        message:
          sanitizeMessage(data?.message || data?.error) ||
          'Render deployment request was not accepted.',
      }
    }

    return normalizeDeployResponse(data, 'render')
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

/**
 * Triggers Cloudflare Pages deployment via POST /api/projects/cloudflare/deploy.
 * Uses { projectId, async: true } so the backend returns immediately for status polling.
 */
export const deployToCloudflare = async (projectId, options = {}) => {
  if (!projectId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'MISSING_PROJECT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'A valid project ID is required to deploy to Cloudflare Pages.',
    }
  }

  try {
    const response = await api.post(
      '/projects/cloudflare/deploy',
      { projectId: String(projectId).trim(), async: true },
      {
        signal: options.signal,
        timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
      }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'CLOUDFLARE_DEPLOYMENT_FAILED',
        uncertainOutcome: !data?.deployId,
        retryAfterSeconds: null,
        message:
          sanitizeMessage(data?.message || data?.error) ||
          'Cloudflare Pages deployment request was not accepted.',
      }
    }

    return normalizeDeployResponse(data, 'cloudflare')
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

/**
 * Fetches live Render deployment status via
 * GET /api/projects/render/:serviceId/:deployId/status
 */
export const getRenderDeploymentStatus = async (
  serviceId,
  deployId,
  { signal } = {}
) => {
  if (!serviceId || !deployId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_IDENTIFIER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_IDENTIFIER,
    }
  }

  try {
    const response = await api.get(
      `/projects/render/${encodeURIComponent(String(serviceId))}/${encodeURIComponent(String(deployId))}/status`,
      { signal, timeout: STATUS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        message: 'Received an unexpected status response from Render.',
      }
    }

    return normalizeDeployResponse(data, 'render')
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

/**
 * Fetches live Cloudflare Pages deployment status via
 * GET /api/projects/cloudflare/:projectName/:deployId/status
 */
export const getCloudflareDeploymentStatus = async (
  projectName,
  deployId,
  { signal } = {}
) => {
  if (!projectName || !deployId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_IDENTIFIER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_IDENTIFIER,
    }
  }

  try {
    const response = await api.get(
      `/projects/cloudflare/${encodeURIComponent(String(projectName))}/${encodeURIComponent(String(deployId))}/status`,
      { signal, timeout: STATUS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        message: 'Received an unexpected status response from Cloudflare Pages.',
      }
    }

    return normalizeDeployResponse(data, 'cloudflare')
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
    typeof entry.level === 'string' ? entry.level.trim().toLowerCase() : ''
  const rawTag =
    typeof entry.tag === 'string' ? entry.tag.trim().toUpperCase() : ''

  let level = 'info'
  if (rawLevel === 'error' || rawTag === 'ERROR') {
    level = 'error'
  } else if (rawLevel === 'warn' || rawLevel === 'warning' || rawTag === 'WARN' || rawTag === 'WARNING') {
    level = 'warning'
  } else if (rawLevel === 'success' || rawTag === 'SUCCESS') {
    level = 'success'
  }

  const rawMessage =
    typeof entry.message === 'string' && entry.message.trim()
      ? entry.message.trim()
      : typeof entry.formatted === 'string'
        ? entry.formatted.trim()
        : ''

  if (!rawMessage) return null

  return {
    id:
      typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : `seq-${sequence}`,
    sequence,
    timestamp:
      typeof entry.timestamp === 'string' && entry.timestamp.trim()
        ? entry.timestamp.trim()
        : null,
    level,
    source: entry.source === 'render' || entry.source === 'cloudflare' ? entry.source : 'deploymind',
    tag: rawTag || level.toUpperCase(),
    message: sanitizeLogText(rawMessage),
  }
}

const normalizeLogsResponse = (data, provider, fallbackAfterSequence = 0) => {
  const rawLogs = Array.isArray(data?.logs) ? data.logs : []
  const logs = rawLogs
    .map((item, idx) => normalizeLogEntry(item, fallbackAfterSequence + idx + 1))
    .filter(Boolean)

  return {
    provider,
    status: typeof data?.status === 'string' ? data.status : null,
    rawStatus: typeof data?.rawStatus === 'string' ? data.rawStatus : null,
    logsAvailable:
      typeof data?.logsAvailable === 'boolean' ? data.logsAvailable : null,
    logsNote: data?.logsNote ? sanitizeLogText(String(data.logsNote)) : null,
    count: logs.length,
    lastSequence:
      typeof data?.lastSequence === 'number' && Number.isFinite(data.lastSequence)
        ? data.lastSequence
        : logs.length > 0
          ? logs[logs.length - 1].sequence
          : fallbackAfterSequence,
    lastTimestamp:
      typeof data?.lastTimestamp === 'string' ? data.lastTimestamp : null,
    logs,
  }
}

/**
 * Retrieves incremental Render deployment logs via
 * GET /api/projects/render/:serviceId/:deployId/logs?afterSequence=N
 */
export const getRenderDeploymentLogs = async (
  serviceId,
  deployId,
  { afterSequence = 0, since = null, signal } = {}
) => {
  if (!serviceId || !deployId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_IDENTIFIER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_IDENTIFIER,
    }
  }

  const params = {}
  if (Number.isFinite(Number(afterSequence)) && Number(afterSequence) > 0) {
    params.afterSequence = Number(afterSequence)
  }
  if (typeof since === 'string' && since.trim()) {
    params.since = since.trim()
  }

  try {
    const response = await api.get(
      `/projects/render/${encodeURIComponent(String(serviceId))}/${encodeURIComponent(String(deployId))}/logs`,
      { params, signal, timeout: LOGS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        message: 'Received an unexpected log response from Render.',
      }
    }

    return normalizeLogsResponse(data, 'render', Number(afterSequence) || 0)
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

/**
 * Retrieves incremental Cloudflare Pages deployment logs via
 * GET /api/projects/cloudflare/:projectName/:deployId/logs?afterSequence=N
 */
export const getCloudflareDeploymentLogs = async (
  projectName,
  deployId,
  { afterSequence = 0, since = null, signal } = {}
) => {
  if (!projectName || !deployId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_DEPLOYMENT_IDENTIFIER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: DEPLOY_ERROR_MESSAGES.INVALID_DEPLOYMENT_IDENTIFIER,
    }
  }

  const params = {}
  if (Number.isFinite(Number(afterSequence)) && Number(afterSequence) > 0) {
    params.afterSequence = Number(afterSequence)
  }
  if (typeof since === 'string' && since.trim()) {
    params.since = since.trim()
  }

  try {
    const response = await api.get(
      `/projects/cloudflare/${encodeURIComponent(String(projectName))}/${encodeURIComponent(String(deployId))}/logs`,
      { params, signal, timeout: LOGS_POLL_TIMEOUT_MS }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'INVALID_RESPONSE',
        uncertainOutcome: false,
        retryAfterSeconds: null,
        message: 'Received an unexpected log response from Cloudflare Pages.',
      }
    }

    return normalizeLogsResponse(data, 'cloudflare', Number(afterSequence) || 0)
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: false })
  }
}

/**
 * Retries deployment on an existing Render service via
 * POST /api/projects/render/:serviceId/retry.
 * Does NOT require a ZIP file and never creates duplicate repositories/services.
 */
export const retryRenderDeployment = async (serviceId, options = {}) => {
  if (!serviceId) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_SERVICE_IDENTIFIER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'A valid Render service ID is required to retry deployment.',
    }
  }

  const body = {
    clearCache: options.clearCache === 'do_not_clear' ? 'do_not_clear' : 'clear',
  }
  if (typeof options.retryToken === 'string' && options.retryToken.trim()) {
    body.retryToken = options.retryToken.trim()
  }

  try {
    const response = await api.post(
      `/projects/render/${encodeURIComponent(String(serviceId))}/retry`,
      body,
      {
        signal: options.signal,
        timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
      }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'DEPLOYMENT_FAILED',
        uncertainOutcome: !data?.deployId,
        retryAfterSeconds: null,
        message:
          sanitizeLogText(data?.message || data?.error) ||
          'Render retry request was not accepted.',
      }
    }

    return normalizeDeployResponse(data, 'render')
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

/**
 * Retries deployment on an existing Cloudflare Pages project via
 * POST /api/projects/cloudflare/:projectName/retry.
 * Does NOT require a ZIP file and never creates duplicate repositories/projects.
 */
export const retryCloudflareDeployment = async (projectName, options = {}) => {
  if (!projectName) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_CLOUDFLARE_PROJECT_NAME',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'A valid Cloudflare Pages project name is required to retry deployment.',
    }
  }

  const body = { async: true }
  if (typeof options.deployId === 'string' && options.deployId.trim()) {
    body.deployId = options.deployId.trim()
  }
  if (typeof options.retryToken === 'string' && options.retryToken.trim()) {
    body.retryToken = options.retryToken.trim()
  }

  try {
    const response = await api.post(
      `/projects/cloudflare/${encodeURIComponent(String(projectName))}/retry`,
      body,
      {
        signal: options.signal,
        timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
      }
    )

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'CLOUDFLARE_DEPLOYMENT_FAILED',
        uncertainOutcome: !data?.deployId,
        retryAfterSeconds: null,
        message:
          sanitizeLogText(data?.message || data?.error) ||
          'Cloudflare Pages retry request was not accepted.',
      }
    }

    return normalizeDeployResponse(data, 'cloudflare')
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

/**
 * Publishes the latest confirmed source version to an EXISTING hosting target
 * (Render service or Cloudflare Pages project) via POST /api/projects/:id/publish-update.
 * Preserves existing service IDs, repositories, and production website URLs.
 * Never creates duplicate services, repositories, or source versions.
 */
export const publishProjectUpdate = async (
  projectId,
  { provider, expectedVersionNumber } = {},
  options = {}
) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'A valid project ID is required to publish an update.',
    }
  }

  const normalizedProvider =
    typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  if (normalizedProvider !== 'render' && normalizedProvider !== 'cloudflare') {
    throw {
      isNormalizedDeploymentError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROVIDER',
      uncertainOutcome: false,
      retryAfterSeconds: null,
      message: 'Choose either Render or Cloudflare Pages to publish this update.',
    }
  }

  const payload = { provider: normalizedProvider }
  if (
    expectedVersionNumber !== undefined &&
    expectedVersionNumber !== null &&
    Number.isInteger(Number(expectedVersionNumber)) &&
    Number(expectedVersionNumber) >= 0
  ) {
    payload.expectedVersionNumber = Number(expectedVersionNumber)
  }

  try {
    const response = await api.post(
      `/projects/${encodeURIComponent(projectId.trim())}/publish-update`,
      payload,
      {
        signal: options.signal,
        timeout: options.timeout ?? DEPLOY_SUBMIT_TIMEOUT_MS,
      }
    )

    const data = response?.data
    if (!data || data.success !== true || !data.deployId) {
      throw {
        isNormalizedDeploymentError: true,
        canceled: false,
        status: 502,
        code: data?.code || 'PUBLISH_UPDATE_FAILED',
        uncertainOutcome: !data?.deployId,
        retryAfterSeconds: null,
        message:
          sanitizeLogText(data?.message || data?.error) ||
          'Update publish request was not accepted.',
      }
    }

    const base = normalizeDeployResponse(data, normalizedProvider)
    return {
      ...base,
      projectId: data.projectId ? String(data.projectId) : projectId.trim(),
      versionId: data.versionId ? String(data.versionId) : null,
      versionNumber: Number.isInteger(data.versionNumber)
        ? data.versionNumber
        : null,
      requestedCommitSha:
        typeof data.requestedCommitSha === 'string'
          ? data.requestedCommitSha
          : null,
      exactCommitGuaranteed: Boolean(data.exactCommitGuaranteed),
      productionUrl:
        typeof data.productionUrl === 'string' && data.productionUrl.trim()
          ? data.productionUrl.trim()
          : base.liveUrl || null,
      reusedExistingTarget: Boolean(data.reusedExistingTarget),
    }
  } catch (error) {
    throw normalizeDeploymentError(error, { isSubmission: true })
  }
}

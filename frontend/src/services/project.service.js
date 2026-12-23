import { isCancel } from 'axios'
import api from '@/services/api'
import { getSafeHttpUrl, parseDateValue } from '@/utils/projectFormat'

const ALLOWED_SORT_FIELDS = new Set(['createdAt', 'updatedAt', 'name'])
const ALLOWED_SORT_ORDERS = new Set(['asc', 'desc'])
const ALLOWED_PROJECT_STATUSES = new Set([
  'active',
  'repo_created',
  'upload_failed',
  'archived',
])

const sanitizeQueryParams = (params = {}) => {
  const cleaned = {}

  if (Number.isInteger(params.page) && params.page >= 1 && params.page <= 10000) {
    cleaned.page = params.page
  }

  if (Number.isInteger(params.limit) && params.limit >= 1) {
    cleaned.limit = Math.min(params.limit, 100)
  }

  if (typeof params.search === 'string' && params.search.trim()) {
    cleaned.search = params.search.trim().slice(0, 100)
  }

  if (typeof params.framework === 'string' && params.framework.trim()) {
    cleaned.framework = params.framework.trim().slice(0, 100)
  }

  if (
    typeof params.status === 'string' &&
    ALLOWED_PROJECT_STATUSES.has(params.status.trim().toLowerCase())
  ) {
    cleaned.status = params.status.trim().toLowerCase()
  }

  if (typeof params.archived === 'boolean') {
    cleaned.archived = params.archived
  }

  if (typeof params.pinFirst === 'boolean') {
    cleaned.pinFirst = params.pinFirst
  }

  if (
    typeof params.sortBy === 'string' &&
    ALLOWED_SORT_FIELDS.has(params.sortBy.trim())
  ) {
    cleaned.sortBy = params.sortBy.trim()
  }

  if (
    typeof params.sortOrder === 'string' &&
    ALLOWED_SORT_ORDERS.has(params.sortOrder.trim().toLowerCase())
  ) {
    cleaned.sortOrder = params.sortOrder.trim().toLowerCase()
  }

  return cleaned
}

export const normalizeProjectError = (error) => {
  if (isCancel(error) || error?.code === 'ERR_CANCELED') {
    return {
      isNormalizedProjectError: true,
      canceled: true,
      status: 0,
      code: 'REQUEST_CANCELED',
      message: 'Request was canceled.',
    }
  }

  if (error?.isNormalizedProjectError) {
    return error
  }

  const response = error?.response
  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedProjectError: true,
        canceled: false,
        status: 0,
        code: 'REQUEST_TIMEOUT',
        message: 'Request timed out while loading projects. Please try again.',
      }
    }

    return {
      isNormalizedProjectError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message:
        'Unable to reach the server. Please check your connection and try again.',
    }
  }

  const status = response.status || 500
  const backendCode =
    typeof response.data?.code === 'string' ? response.data.code : null

  if (status === 401) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      message: 'Your session is no longer active. Please sign in again.',
    }
  }

  if (status === 403) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'PROJECT_ACCESS_DENIED',
      message: 'You do not have permission to view these projects.',
    }
  }

  if (status >= 500) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'PROJECT_LIST_FAILED',
      message: 'The server encountered an error while loading your projects.',
    }
  }

  return {
    isNormalizedProjectError: true,
    canceled: false,
    status,
    code: backendCode || 'PROJECT_REQUEST_FAILED',
    message:
      typeof response.data?.message === 'string' &&
      response.data.message.length <= 160
        ? response.data.message
        : 'Unable to load projects right now. Please try again.',
  }
}

const isValidProjectsResponse = (data) => {
  if (!data || data.success !== true) return false
  if (!Array.isArray(data.projects)) return false

  const pagination = data.pagination
  if (!pagination || typeof pagination !== 'object') return false
  if (
    typeof pagination.total !== 'number' ||
    !Number.isFinite(pagination.total) ||
    pagination.total < 0
  ) {
    return false
  }

  return true
}

/**
 * Fetches paginated projects for the authenticated user via GET /api/projects.
 * Relies on the shared Axios instance for Bearer token attachment, HttpOnly
 * refresh cookie renewal, and session abort coordination.
 */
export const getProjects = async (params = {}, { signal } = {}) => {
  const cleanedParams = sanitizeQueryParams(params)

  try {
    const response = await api.get('/projects', {
      params: cleanedParams,
      signal,
    })

    const data = response?.data
    if (!isValidProjectsResponse(data)) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        message: 'Received an unexpected response while loading your projects.',
      }
    }

    return {
      projects: data.projects,
      pagination: {
        page: Number.isInteger(data.pagination.page) ? data.pagination.page : 1,
        limit: Number.isInteger(data.pagination.limit)
          ? data.pagination.limit
          : cleanedParams.limit ?? data.projects.length,
        total: data.pagination.total,
        totalPages: Number.isInteger(data.pagination.totalPages)
          ? data.pagination.totalPages
          : 0,
        hasNextPage: Boolean(data.pagination.hasNextPage),
        hasPrevPage: Boolean(data.pagination.hasPrevPage),
      },
      counts:
        data.counts && typeof data.counts === 'object'
          ? {
              active:
                typeof data.counts.active === 'number'
                  ? data.counts.active
                  : null,
              archived:
                typeof data.counts.archived === 'number'
                  ? data.counts.archived
                  : null,
            }
          : null,
    }
  } catch (error) {
    throw normalizeProjectError(error)
  }
}

const formatHostingProviders = (providers) => {
  if (!providers || typeof providers !== 'object') return null

  const labels = []
  if (providers.render && providers.render.serviceId) {
    labels.push('Render')
  }
  if (
    providers.cloudflare &&
    (providers.cloudflare.projectId || providers.cloudflare.projectName)
  ) {
    labels.push('Cloudflare Pages')
  }

  return labels.length > 0 ? labels.join(', ') : null
}

/**
 * Maps a raw backend Project record into the shared UI shape used by
 * Dashboard RecentProjects and the Projects page.
 * Never treats project.status === "active", serviceId, projectId,
 * repositoryUrl, or liveUrl as proof that a deployment is live.
 */
export const mapProjectForDashboard = (project) => {
  if (!project || typeof project !== 'object') return null

  const githubUrl = getSafeHttpUrl(project.github?.repositoryUrl)
  const websiteUrl =
    getSafeHttpUrl(project.providers?.render?.liveUrl) ||
    getSafeHttpUrl(project.providers?.cloudflare?.liveUrl)

  return {
    id: project.id ? String(project.id) : null,
    name: typeof project.name === 'string' ? project.name : 'Untitled project',
    slug: typeof project.slug === 'string' ? project.slug : null,
    description:
      typeof project.description === 'string' ? project.description : null,
    framework:
      typeof project.detectedFramework === 'string' &&
      project.detectedFramework.trim()
        ? project.detectedFramework.trim()
        : null,
    hostingProvider: formatHostingProviders(project.providers),
    githubUrl,
    githubRepoName:
      typeof project.github?.name === 'string' && project.github.name.trim()
        ? project.github.name.trim()
        : null,
    websiteUrl,
    lifecycleStatus:
      typeof project.status === 'string' && project.status.trim()
        ? project.status.trim().toLowerCase()
        : null,
    // Backend Project schema does not persist live deployment status yet.
    status: 'unknown',
    deletion:
      project.deletion &&
      typeof project.deletion === 'object' &&
      project.deletion.cleanupStatus &&
      project.deletion.cleanupStatus !== 'idle'
        ? project.deletion
        : null,
    compatibility:
      project.compatibility && typeof project.compatibility === 'object'
        ? project.compatibility
        : null,
    archivedAt: project.archivedAt ?? null,
    isPinned: Boolean(project.isPinned),
    pinnedAt: project.pinnedAt ?? null,
    updatedAt: project.updatedAt ?? project.createdAt ?? null,
    createdAt: project.createdAt ?? null,
  }
}

const parseTimestampMs = (value) => {
  const date = parseDateValue(value)
  return date ? date.getTime() : null
}

/**
 * Derives honest project creation/modification updates from createdAt/updatedAt.
 * Avoids duplicate entries when both timestamps represent the same operation.
 * Never fabricates deployment events.
 */
const ANALYSIS_TIMEOUT_MS = 60000

const ANALYSIS_ERROR_MESSAGES = {
  MISSING_ZIP_FILE: 'Please select a .zip archive before starting analysis.',
  UNSUPPORTED_FILE_TYPE: 'Only .zip archives are allowed. Please choose a valid ZIP file.',
  FILE_TOO_LARGE: 'The uploaded ZIP file exceeds the 20 MB server limit.',
  UNEXPECTED_FILE_FIELD: 'Invalid upload request format. Please try again.',
  INVALID_ZIP: 'The selected ZIP archive is empty or corrupted.',
  INVALID_ZIP_SIGNATURE: 'The selected file is not a valid ZIP archive.',
  CREDENTIAL_DETECTED:
    'Security check failed: potential credentials or private keys were detected in your archive. Remove sensitive files and try again.',
  MISSING_PACKAGE_JSON:
    'Missing package.json for this JavaScript/TypeScript project. Include package.json (or index.html for a static site).',
  MISSING_PROJECT_FILES:
    'Could not find core project files (package.json, index.html, requirements.txt, pyproject.toml, pom.xml, or build.gradle).',
  MISSING_BUILD_CONFIGURATION:
    'A required "build" script is missing in package.json for this framework.',
  CONFLICTING_LOCKFILES:
    'Conflicting package manager lockfiles were detected. Keep only one lockfile in your project root.',
  UNSUPPORTED_PROVIDER: 'The requested deployment provider is not supported for this project.',
  AI_CONFIG_VALIDATION_FAILED:
    'Generated deployment configuration did not pass safety validation. Please review your project files and retry.',
  MANUAL_CONFIGURATION_REQUIRED:
    'Automatic analysis could not confidently determine deployment settings for this project. Manual configuration will be needed in a future step.',
  RATE_LIMIT_EXCEEDED: 'Too many analysis requests. Please wait a moment and try again.',
}

const sanitizeServerMessage = (rawMessage) => {
  if (typeof rawMessage !== 'string') return null
  const trimmed = rawMessage.trim()
  if (!trimmed || trimmed.length > 240) return null
  // Strip any accidental absolute filesystem paths before displaying
  return trimmed
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[path]')
    .replace(/\/(?:Users|home|var|tmp|opt|app|etc)\/[^\s"'<>]+/g, '[path]')
}

export const normalizeAnalysisError = (error) => {
  if (isCancel(error) || error?.code === 'ERR_CANCELED') {
    return {
      isNormalizedAnalysisError: true,
      canceled: true,
      status: 0,
      code: 'REQUEST_CANCELED',
      message: 'Analysis request was canceled in your browser.',
    }
  }

  if (error?.isNormalizedAnalysisError) {
    return error
  }

  const response = error?.response
  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedAnalysisError: true,
        canceled: false,
        status: 0,
        code: 'ANALYSIS_TIMEOUT',
        message: 'Project analysis timed out. Please try again with a smaller archive.',
      }
    }

    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message:
        'Unable to reach the server. Please check your connection and try again.',
    }
  }

  const status = response.status || 500
  const backendCode =
    typeof response.data?.code === 'string' ? response.data.code : null

  if (status === 401) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      message: 'Your session is no longer active. Please sign in again.',
    }
  }

  if (status === 403) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode || 'ACCESS_DENIED',
      message: 'You do not have permission to analyze projects.',
    }
  }

  if (status === 413) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode || 'FILE_TOO_LARGE',
      message: ANALYSIS_ERROR_MESSAGES.FILE_TOO_LARGE,
    }
  }

  if (status === 429) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode || 'RATE_LIMIT_EXCEEDED',
      message: ANALYSIS_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED,
    }
  }

  const mappedMessage = backendCode ? ANALYSIS_ERROR_MESSAGES[backendCode] : null
  const safeBackendMsg = sanitizeServerMessage(response.data?.message)

  // Preserve safe details (e.g. suggestions array) without leaking env/stack/paths
  const suggestions = Array.isArray(response.data?.details?.suggestions)
    ? response.data.details.suggestions
        .filter((s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 180)
        .slice(0, 4)
    : []

  if (backendCode === 'MANUAL_CONFIGURATION_REQUIRED') {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode,
      message: safeBackendMsg || ANALYSIS_ERROR_MESSAGES.MANUAL_CONFIGURATION_REQUIRED,
      suggestions,
      requiresManualConfiguration: true,
    }
  }

  if (mappedMessage) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode,
      message:
        status === 400 && safeBackendMsg ? safeBackendMsg : mappedMessage,
      suggestions,
    }
  }

  if (status >= 500) {
    return {
      isNormalizedAnalysisError: true,
      canceled: false,
      status,
      code: backendCode || 'PROJECT_ANALYSIS_FAILED',
      message: 'The server encountered an error while analyzing your project.',
      suggestions,
    }
  }

  return {
    isNormalizedAnalysisError: true,
    canceled: false,
    status,
    code: backendCode || 'PROJECT_ANALYSIS_FAILED',
    message:
      safeBackendMsg || 'Unable to analyze this project archive. Please try again.',
    suggestions,
  }
}

const normalizeAnalysisResponse = (data, fallbackFilename) => {
  const analysis = data.analysis && typeof data.analysis === 'object' ? data.analysis : {}
  const config =
    data.configuration && typeof data.configuration === 'object'
      ? data.configuration
      : {}

  const rawConfidence =
    typeof data.confidenceScore === 'number' && Number.isFinite(data.confidenceScore)
      ? Math.max(0, Math.min(100, Math.round(data.confidenceScore)))
      : null

  const cleanString = (value) =>
    typeof value === 'string' && value.trim() ? value.trim() : null

  const supportedProviders = Array.isArray(data.supportedProviders)
    ? data.supportedProviders.filter((p) => typeof p === 'string' && p.trim())
    : []

  const warnings = Array.isArray(data.warnings)
    ? data.warnings
        .filter((w) => typeof w === 'string' && w.trim())
        .map((w) => w.trim())
    : []

  const requiredEnvironmentVariables = Array.isArray(
    data.requiredEnvironmentVariables
  )
    ? data.requiredEnvironmentVariables
        .filter((env) => typeof env === 'string' && env.trim())
        .map((env) => env.trim())
    : []

  const providerCompatibility =
    data.providerCompatibility &&
    typeof data.providerCompatibility === 'object' &&
    !Array.isArray(data.providerCompatibility)
      ? data.providerCompatibility
      : {}

  return {
    uploadedZipFilename: cleanString(data.uploadedZipFilename) || fallbackFilename || null,
    durationMs:
      typeof data.durationMs === 'number' && Number.isFinite(data.durationMs)
        ? data.durationMs
        : null,
    analysisMethod: cleanString(data.analysisMethod),
    aiUsed: Boolean(data.aiUsed),
    aiProvider: cleanString(data.aiProvider) || cleanString(data.provider),
    fallbackTriggered: Boolean(data.fallbackTriggered),
    confidenceScore: rawConfidence,
    framework: cleanString(data.framework) || cleanString(analysis.framework),
    frameworkVersion: cleanString(data.frameworkVersion),
    language: cleanString(data.language) || cleanString(analysis.programmingLanguage),
    projectType: cleanString(data.projectType) || cleanString(analysis.projectType),
    packageManager: cleanString(data.packageManager),
    rootDirectory: cleanString(data.rootDirectory),
    entryPoint: cleanString(data.entryPoint),
    runtimeVersion: cleanString(data.runtimeVersion),
    configuration: {
      installCommand: cleanString(config.installCommand) ?? cleanString(analysis.installationCommand),
      buildCommand: cleanString(config.buildCommand) ?? cleanString(analysis.buildCommand),
      startCommand: cleanString(config.startCommand) ?? cleanString(analysis.startCommand),
      outputDir: cleanString(config.outputDir) ?? cleanString(analysis.outputDirectory),
    },
    recommendedProvider: cleanString(data.recommendedProvider),
    supportedProviders,
    providerCompatibility,
    warnings,
    requiredEnvironmentVariables,
    isFullstack: Boolean(data.isFullstack),
    deploymentLimitation: cleanString(data.deploymentLimitation),
  }
}

/**
 * Sends a ZIP archive to POST /api/projects/analyze using multipart FormData
 * under field name "file". Uses the shared authenticated Axios instance.
 * Never retries automatically and does not create a GitHub repo or DB record.
 */
export const analyzeProject = async (file, options = {}) => {
  if (!file) {
    throw {
      isNormalizedAnalysisError: true,
      canceled: false,
      status: 400,
      code: 'MISSING_ZIP_FILE',
      message: ANALYSIS_ERROR_MESSAGES.MISSING_ZIP_FILE,
    }
  }

  const formData = new FormData()
  formData.append('file', file)

  try {
    const response = await api.post('/projects/analyze', formData, {
      signal: options.signal,
      timeout: options.timeout ?? ANALYSIS_TIMEOUT_MS,
      onUploadProgress: options.onUploadProgress,
    })

    const data = response?.data
    if (!data || data.success !== true) {
      throw {
        isNormalizedAnalysisError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        message: 'Received an unexpected response from the project analyzer.',
      }
    }

    return normalizeAnalysisResponse(data, file.name)
  } catch (error) {
    throw normalizeAnalysisError(error)
  }
}

const UPLOAD_TIMEOUT_MS = 120000

const UPLOAD_ERROR_MESSAGES = {
  MISSING_ZIP_FILE: 'Please select a .zip archive before creating the project.',
  INVALID_REPOSITORY_NAME:
    'Project name must be 1–100 characters using only letters, numbers, dots (.), underscores (_), or hyphens (-).',
  INVALID_VISIBILITY: 'Visibility must be either Private or Public.',
  UNSUPPORTED_FILE_TYPE: 'Only .zip archives are allowed.',
  FILE_TOO_LARGE: 'The selected ZIP file exceeds the 20 MB upload limit.',
  INVALID_ZIP: 'The selected ZIP archive is empty or invalid.',
  INVALID_ZIP_SIGNATURE: 'The selected file is not a valid ZIP archive.',
  CREDENTIAL_DETECTED:
    'Security check failed: potential credentials or private keys were found inside your archive. Remove them and try again.',
  DUPLICATE_PROJECT_SLUG:
    'An active project with this name already exists in your account. Choose a different project name.',
  DUPLICATE_REPOSITORY:
    'A GitHub repository with this name already exists. Choose a different project name.',
  REPOSITORY_ALREADY_EXISTS:
    'This project already has a linked repository. Use a different name or retry only the preserved upload.',
  REPOSITORY_OWNERSHIP_CONFLICT:
    'This repository name is already associated with another account. Choose a different project name.',
  DUPLICATE_GITHUB_REPOSITORY:
    'This GitHub repository is already linked to another project.',
  INSUFFICIENT_PERMISSIONS:
    'GitHub permissions are insufficient to create or update this repository. Please check backend integration settings.',
  INVALID_TOKEN:
    'GitHub authentication failed on the server. Please contact the administrator.',
  DATABASE_PERSISTENCE_UNCERTAIN:
    'Your repository may have been created, but saving project details was uncertain. Check your projects list before retrying.',
  RATE_LIMIT_EXCEEDED:
    'Rate limit exceeded (GitHub or server). Please wait a moment before trying again.',
  INVALID_BUILD_CONFIGURATION:
    'One or more custom build configuration values are invalid or unsafe.',
  PROTECTED_FIELD_NOT_ALLOWED:
    'Protected project fields cannot be modified directly.',
  RETRY_OWNERSHIP_MISMATCH:
    'The retry token does not match this project or account.',
}

export const normalizeUploadError = (error) => {
  if (isCancel(error) || error?.code === 'ERR_CANCELED') {
    return {
      isNormalizedUploadError: true,
      canceled: true,
      status: 0,
      code: 'REQUEST_CANCELED',
      message: 'Project creation request was canceled.',
    }
  }

  if (error?.isNormalizedUploadError) {
    return error
  }

  const response = error?.response
  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedUploadError: true,
        canceled: false,
        status: 0,
        code: 'UPLOAD_TIMEOUT',
        uncertainOutcome: true,
        message:
          'The request timed out. The server may have already created the repository — check your projects list before retrying.',
      }
    }

    return {
      isNormalizedUploadError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      uncertainOutcome: true,
      message:
        'Connection was interrupted. Please verify whether the project was created before trying again.',
    }
  }

  const status = response.status || 500
  const data = response.data || {}
  const backendCode = typeof data.code === 'string' ? data.code : null

  if (status === 401) {
    return {
      isNormalizedUploadError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      message: 'Your session is no longer active. Please sign in again.',
    }
  }

  if (status === 403) {
    return {
      isNormalizedUploadError: true,
      canceled: false,
      status,
      code: backendCode || 'ACCESS_DENIED',
      message:
        (backendCode && UPLOAD_ERROR_MESSAGES[backendCode]) ||
        'You do not have permission to perform this action.',
    }
  }

  const safeMsg = sanitizeServerMessage(data.message)
  const mappedMsg = backendCode ? UPLOAD_ERROR_MESSAGES[backendCode] : null

  const preserved =
    data.repositoryPreserved === true
      ? {
          repositoryPreserved: true,
          projectId: data.projectId ? String(data.projectId) : null,
          projectName: typeof data.projectName === 'string' ? data.projectName : null,
          repositoryId: Number.isInteger(data.repositoryId) ? data.repositoryId : null,
          repositoryUrl: getSafeHttpUrl(data.repositoryUrl),
          visibility: typeof data.visibility === 'string' ? data.visibility : null,
          defaultBranch:
            typeof data.defaultBranch === 'string' ? data.defaultBranch : 'main',
          uploadStatus: typeof data.uploadStatus === 'string' ? data.uploadStatus : null,
          commitSha: typeof data.commitSha === 'string' ? data.commitSha : null,
          retryToken:
            typeof data.retryToken === 'string' && data.retryToken.trim()
              ? data.retryToken.trim()
              : null,
        }
      : { repositoryPreserved: false }

  return {
    isNormalizedUploadError: true,
    canceled: false,
    status,
    code: backendCode || 'PROJECT_UPLOAD_FAILED',
    uncertainOutcome:
      backendCode === 'DATABASE_PERSISTENCE_UNCERTAIN' ||
      data.uploadStatus === 'completed_db_uncertain',
    message:
      status === 400 && safeMsg
        ? safeMsg
        : mappedMsg ||
          safeMsg ||
          'Unable to create the project. Please review your details and try again.',
    ...preserved,
  }
}

const normalizeBuildConfigObject = (raw) => {
  const cfg = raw && typeof raw === 'object' ? raw : {}
  const clean = (val) => {
    if (typeof val !== 'string') return ''
    const trimmed = val.trim()
    if (!trimmed || /^none(?:\s+required)?$/i.test(trimmed)) return ''
    return trimmed
  }

  return {
    packageManager: clean(cfg.packageManager),
    rootDirectory: clean(cfg.rootDirectory) === '.' ? '' : clean(cfg.rootDirectory),
    installCommand: clean(cfg.installCommand),
    buildCommand: clean(cfg.buildCommand),
    startCommand: clean(cfg.startCommand),
    outputDir: clean(cfg.outputDir),
    runtimeVersion: clean(cfg.runtimeVersion),
  }
}

/**
 * Returns only buildConfig fields whose edited value differs from the
 * backend-persisted value, or null if no PATCH update is needed.
 */
export const buildConfigDiff = (editedConfig, persistedConfig) => {
  const edited = normalizeBuildConfigObject(editedConfig)
  const persisted = normalizeBuildConfigObject(persistedConfig)
  const diff = {}

  for (const key of [
    'packageManager',
    'rootDirectory',
    'installCommand',
    'buildCommand',
    'startCommand',
    'outputDir',
    'runtimeVersion',
  ]) {
    if (edited[key] !== persisted[key]) {
      diff[key] = edited[key] === '' ? null : edited[key]
    }
  }

  return Object.keys(diff).length > 0 ? diff : null
}

/**
 * Uploads the original ZIP archive to POST /api/projects/upload using multipart
 * FormData. Handles extraction, GitHub repository creation/reuse, source commit,
 * and MongoDB Project persistence in a single backend request.
 * Never retries automatically.
 */
export const uploadProject = async (data, options = {}) => {
  const { file, name, visibility = 'private', description, projectId, retryToken } =
    data || {}

  if (!file) {
    throw {
      isNormalizedUploadError: true,
      canceled: false,
      status: 400,
      code: 'MISSING_ZIP_FILE',
      message: UPLOAD_ERROR_MESSAGES.MISSING_ZIP_FILE,
    }
  }

  const formData = new FormData()
  formData.append('file', file)
  formData.append('name', String(name || '').trim())
  formData.append('visibility', visibility === 'public' ? 'public' : 'private')

  if (typeof description === 'string' && description.trim()) {
    formData.append('description', description.trim())
  }
  if (typeof projectId === 'string' && projectId.trim()) {
    formData.append('projectId', projectId.trim())
  }
  if (typeof retryToken === 'string' && retryToken.trim()) {
    formData.append('retryToken', retryToken.trim())
  }

  try {
    const response = await api.post('/projects/upload', formData, {
      signal: options.signal,
      timeout: options.timeout ?? UPLOAD_TIMEOUT_MS,
      onUploadProgress: options.onUploadProgress,
    })

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.projectId) {
      throw {
        isNormalizedUploadError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        uncertainOutcome: true,
        message:
          'Received an unexpected response after project upload. Check your projects list before retrying.',
      }
    }

    return {
      projectId: String(resData.projectId),
      projectName: resData.projectName || name,
      uploadedZipFilename: resData.uploadedZipFilename || file.name,
      repositoryCreationStatus: resData.repositoryCreationStatus || null,
      repositoryId: Number.isInteger(resData.repositoryId)
        ? resData.repositoryId
        : null,
      repositoryUrl: getSafeHttpUrl(resData.repositoryUrl),
      visibility: resData.visibility || visibility,
      defaultBranch: resData.defaultBranch || 'main',
      uploadedFilesCount:
        typeof resData.uploadedFilesCount === 'number'
          ? resData.uploadedFilesCount
          : null,
      commitSha:
        typeof resData.commitSha === 'string' ? resData.commitSha : null,
      uploadStatus: resData.uploadStatus || 'completed',
      detectedFramework: resData.detectedFramework || null,
      projectType: resData.projectType || null,
      language: resData.language || null,
      buildConfig:
        resData.buildConfig && typeof resData.buildConfig === 'object'
          ? resData.buildConfig
          : {},
      durationMs:
        typeof resData.durationMs === 'number' ? resData.durationMs : null,
    }
  } catch (error) {
    throw normalizeUploadError(error)
  }
}

/**
 * Normalizes PATCH / DELETE /api/projects/:id errors without leaking raw
 * stack traces, database errors, or filesystem paths.
 */
export const normalizeProjectMutationError = (error, action = 'update') => {
  if (isCancel(error) || error?.code === 'ERR_CANCELED') {
    return {
      isNormalizedProjectError: true,
      canceled: true,
      status: 0,
      code: 'REQUEST_CANCELED',
      field: null,
      uncertainOutcome: false,
      message: 'Request was canceled.',
    }
  }

  if (error?.isNormalizedProjectError) {
    return error
  }

  const isDelete = action === 'delete'
  const response = error?.response

  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedProjectError: true,
        canceled: false,
        status: 0,
        code: 'REQUEST_TIMEOUT',
        field: null,
        uncertainOutcome: true,
        message: isDelete
          ? 'The removal request timed out. The project may have already been removed — refresh your projects list before trying again.'
          : 'The save request timed out. Your changes may have been saved — check your project before trying again.',
      }
    }

    return {
      isNormalizedProjectError: true,
      canceled: false,
      status: 0,
      code: 'NETWORK_ERROR',
      field: null,
      uncertainOutcome: true,
      message: isDelete
        ? 'Connection was interrupted while removing this project. Refresh your projects list to confirm its status before trying again.'
        : 'Unable to reach the server. Check your connection and try again.',
    }
  }

  const status = response.status || 500
  const data = response.data || {}
  const backendCode = typeof data.code === 'string' ? data.code : null
  const safeMsg = sanitizeServerMessage(data.message)

  if (status === 401) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'AUTHENTICATION_REQUIRED',
      field: null,
      uncertainOutcome: false,
      message: 'Your session is no longer active. Please sign in again.',
    }
  }

  if (status === 403) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'PROJECT_ACCESS_DENIED',
      field: null,
      uncertainOutcome: false,
      message:
        backendCode === 'PROTECTED_FIELD_NOT_ALLOWED'
          ? 'One or more protected project fields cannot be modified.'
          : isDelete
            ? 'You do not have permission to remove this project.'
            : 'You do not have permission to update this project.',
    }
  }

  if (status === 404) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'PROJECT_NOT_FOUND',
      field: null,
      uncertainOutcome: false,
      message:
        'This project could not be found or has already been removed. Refresh your projects list.',
    }
  }

  if (status === 409) {
    const isDuplicateSlug = backendCode === 'DUPLICATE_PROJECT_SLUG'
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'CONFLICT',
      field: isDuplicateSlug ? 'name' : null,
      uncertainOutcome: false,
      message: isDuplicateSlug
        ? 'An active project with a matching name already exists in your account. Choose a different name.'
        : safeMsg ||
          'This project could not be updated due to a conflict with its current state.',
    }
  }

  if (status === 429) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'RATE_LIMIT_EXCEEDED',
      field: null,
      uncertainOutcome: false,
      message: 'Too many requests. Please wait a moment and try again.',
    }
  }

  if (status === 400) {
    let field = null
    if (
      backendCode === 'INVALID_PROJECT_NAME' ||
      backendCode === 'INVALID_PROJECT_SLUG'
    ) {
      field = 'name'
    } else if (
      backendCode === 'INVALID_PROJECT_FIELD' &&
      safeMsg &&
      /description/i.test(safeMsg)
    ) {
      field = 'description'
    }

    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || 'VALIDATION_ERROR',
      field,
      uncertainOutcome: false,
      message:
        safeMsg ||
        (isDelete
          ? 'Unable to remove this project right now.'
          : 'Please review your project details and try again.'),
    }
  }

  if (status >= 500) {
    return {
      isNormalizedProjectError: true,
      canceled: false,
      status,
      code: backendCode || (isDelete ? 'PROJECT_DELETE_FAILED' : 'PROJECT_UPDATE_FAILED'),
      field: null,
      uncertainOutcome: isDelete,
      message: isDelete
        ? 'The server encountered an error while removing this project. Refresh your projects list before trying again.'
        : 'The server encountered an error while saving your changes. Please try again.',
    }
  }

  return {
    isNormalizedProjectError: true,
    canceled: false,
    status,
    code: backendCode || (isDelete ? 'PROJECT_DELETE_FAILED' : 'PROJECT_UPDATE_FAILED'),
    field: null,
    uncertainOutcome: false,
    message:
      safeMsg ||
      (isDelete
        ? 'Unable to remove this project right now.'
        : 'Unable to save your changes right now.'),
  }
}

/**
 * Updates allowed project metadata or nested buildConfig fields via
 * PATCH /api/projects/:id without overwriting unrelated fields.
 */
export const updateProject = async (projectId, data = {}, options = {}) => {
  if (!projectId) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to save configuration.',
    }
  }

  try {
    const response = await api.patch(
      `/projects/${encodeURIComponent(String(projectId))}`,
      data,
      {
        signal: options.signal,
        timeout: options.timeout ?? 20000,
      }
    )

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.project) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: false,
        message: 'Received an unexpected response while saving project changes.',
      }
    }

    return resData.project
  } catch (error) {
    throw normalizeProjectMutationError(error, 'update')
  }
}

/**
 * Archives an eligible active project via PATCH /api/projects/:id/archive.
 * Preserves GitHub repositories and hosted websites without calling external providers.
 */
export const archiveProject = async (projectId, options = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to archive this project.',
    }
  }

  try {
    const response = await api.patch(
      `/projects/${encodeURIComponent(projectId.trim())}/archive`,
      {},
      {
        signal: options.signal,
        timeout: options.timeout ?? 20000,
      }
    )

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.project) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: false,
        message: 'Received an unexpected response while archiving this project.',
      }
    }

    return resData.project
  } catch (error) {
    throw normalizeProjectMutationError(error, 'update')
  }
}

/**
 * Restores an archived project back to active status via PATCH /api/projects/:id/restore.
 * Never creates repositories, triggers deployments, or restores deleted_projects records.
 */
export const restoreProject = async (projectId, options = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to restore this project.',
    }
  }

  try {
    const response = await api.patch(
      `/projects/${encodeURIComponent(projectId.trim())}/restore`,
      {},
      {
        signal: options.signal,
        timeout: options.timeout ?? 20000,
      }
    )

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.project) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: false,
        message: 'Received an unexpected response while restoring this project.',
      }
    }

    return resData.project
  } catch (error) {
    throw normalizeProjectMutationError(error, 'update')
  }
}

/**
 * Pins a project for the authenticated user via PATCH /api/projects/:id/pin.
 * Idempotent; never alters updatedAt or calls external providers.
 */
export const pinProject = async (projectId, options = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to pin this project.',
    }
  }

  try {
    const response = await api.patch(
      `/projects/${encodeURIComponent(projectId.trim())}/pin`,
      {},
      {
        signal: options.signal,
        timeout: options.timeout ?? 15000,
      }
    )

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.project) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: false,
        message: 'Received an unexpected response while pinning this project.',
      }
    }

    return resData.project
  } catch (error) {
    throw normalizeProjectMutationError(error, 'update')
  }
}

/**
 * Unpins a project for the authenticated user via PATCH /api/projects/:id/unpin.
 * Idempotent; never alters updatedAt or calls external providers.
 */
export const unpinProject = async (projectId, options = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to unpin this project.',
    }
  }

  try {
    const response = await api.patch(
      `/projects/${encodeURIComponent(projectId.trim())}/unpin`,
      {},
      {
        signal: options.signal,
        timeout: options.timeout ?? 15000,
      }
    )

    const resData = response?.data
    if (!resData || resData.success !== true || !resData.project) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: false,
        message: 'Received an unexpected response while unpinning this project.',
      }
    }

    return resData.project
  } catch (error) {
    throw normalizeProjectMutationError(error, 'update')
  }
}

/**
 * Deletes a project owned by the authenticated user via DELETE /api/projects/:id.
 * Supports optional resource cleanup payload via Axios { data: payload }.
 * Never retries automatically and preserves per-resource cleanup outcomes.
 */
export const deleteProject = async (projectId, payload = null, options = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      field: null,
      uncertainOutcome: false,
      message: 'A valid project ID is required to remove this project.',
    }
  }

  const requestConfig = {
    signal: options.signal,
    timeout: options.timeout ?? 60000,
  }

  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    requestConfig.data = payload
  }

  try {
    const response = await api.delete(
      `/projects/${encodeURIComponent(projectId.trim())}`,
      requestConfig
    )

    const resData = response?.data
    if (!resData || typeof resData !== 'object') {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: true,
        message:
          'Received an unexpected response while removing this project. Refresh your projects list to confirm its status.',
      }
    }

    const cleanup =
      resData.cleanup && typeof resData.cleanup === 'object'
        ? resData.cleanup
        : null
    const hasStructuredResult =
      Boolean(cleanup) || typeof resData.projectDeleted === 'boolean'

    if (!hasStructuredResult && (resData.success !== true || !resData.project?.id)) {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        field: null,
        uncertainOutcome: true,
        message:
          'Received an unexpected response while removing this project. Refresh your projects list to confirm its status.',
      }
    }

    const projectDeleted =
      typeof resData.projectDeleted === 'boolean'
        ? resData.projectDeleted
        : Boolean(resData.success)

    return {
      success: Boolean(resData.success),
      projectId: String(resData.projectId || resData.project?.id || projectId.trim()),
      projectDeleted,
      archived: Boolean(resData.archived ?? resData.project?.archived ?? false),
      partialFailure: Boolean(resData.partialFailure),
      cleanupStatus:
        typeof resData.cleanupStatus === 'string'
          ? resData.cleanupStatus
          : projectDeleted
            ? 'completed'
            : 'failed',
      cleanup: cleanup || {
        render: 'preserved',
        cloudflare: 'preserved',
        github: 'preserved',
      },
      errors:
        resData.errors && typeof resData.errors === 'object'
          ? resData.errors
          : {},
      message: resData.message || (projectDeleted ? 'Project removed successfully.' : 'Cleanup incomplete.'),
      project: projectDeleted
        ? {
            id: String(resData.projectId || resData.project?.id || projectId.trim()),
            status: resData.project?.status || 'deleted',
            deletedAt: resData.project?.deletedAt ?? null,
          }
        : null,
    }
  } catch (error) {
    // Preserve structured cleanup results returned with HTTP 502/409 so UI can show real status & retry
    const resData = error?.response?.data
    if (resData && typeof resData === 'object' && resData.cleanup) {
      return {
        success: false,
        projectId: String(resData.projectId || projectId.trim()),
        projectDeleted: Boolean(resData.projectDeleted),
        archived: Boolean(resData.archived),
        partialFailure: Boolean(resData.partialFailure),
        cleanupStatus: resData.cleanupStatus || 'failed',
        cleanup: resData.cleanup,
        errors:
          resData.errors && typeof resData.errors === 'object'
            ? resData.errors
            : {},
        message:
          sanitizeServerMessage(resData.message) ||
          'External resource cleanup did not complete.',
        project: null,
      }
    }

    throw normalizeProjectMutationError(error, 'delete')
  }
}

/**
 * Fetches a single project record owned by the authenticated user via
 * GET /api/projects/:id. Used as the authoritative source for deployment review.
 */
export const getProjectById = async (projectId, { signal } = {}) => {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw {
      isNormalizedProjectError: true,
      canceled: false,
      status: 400,
      code: 'INVALID_PROJECT_ID',
      message: 'A valid project ID is required.',
    }
  }

  try {
    const response = await api.get(
      `/projects/${encodeURIComponent(projectId.trim())}`,
      { signal }
    )

    const data = response?.data
    if (!data || data.success !== true || !data.project || typeof data.project !== 'object') {
      throw {
        isNormalizedProjectError: true,
        canceled: false,
        status: 500,
        code: 'INVALID_RESPONSE',
        message: 'Received an unexpected response while loading project details.',
      }
    }

    return data.project
  } catch (error) {
    throw normalizeProjectError(error)
  }
}

export const deriveRecentProjectUpdates = (projects = [], maxItems = 5) => {
  if (!Array.isArray(projects) || projects.length === 0) return []

  const entries = []

  for (const project of projects) {
    if (!project || typeof project !== 'object') continue

    const projectId = project.id ? String(project.id) : project.name || 'project'
    const projectName =
      typeof project.name === 'string' && project.name.trim()
        ? project.name.trim()
        : 'Untitled project'

    const createdMs = parseTimestampMs(project.createdAt)
    const updatedMs = parseTimestampMs(project.updatedAt)

    const sameOperation =
      createdMs !== null &&
      updatedMs !== null &&
      Math.abs(updatedMs - createdMs) <= 1000

    if (sameOperation) {
      entries.push({
        id: `${projectId}-created`,
        type: 'project_created',
        projectName,
        description: 'Project created',
        timestamp: project.createdAt,
        sortMs: createdMs,
      })
      continue
    }

    if (updatedMs !== null) {
      entries.push({
        id: `${projectId}-updated`,
        type: 'project_updated',
        projectName,
        description: 'Project updated',
        timestamp: project.updatedAt,
        sortMs: updatedMs,
      })
    }

    if (createdMs !== null) {
      entries.push({
        id: `${projectId}-created`,
        type: 'project_created',
        projectName,
        description: 'Project created',
        timestamp: project.createdAt,
        sortMs: createdMs,
      })
    }
  }

  return entries
    .sort((a, b) => b.sortMs - a.sortMs)
    .slice(0, maxItems)
    .map(({ id, type, projectName, description, timestamp }) => ({
      id,
      type,
      projectName,
      description,
      timestamp,
    }))
}

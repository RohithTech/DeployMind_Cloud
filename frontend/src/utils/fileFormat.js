// Default client-side limits matching backend/utils/uploadConfig.js
// Server limits from GET /api/projects/upload-config remain authoritative.
export const MAX_UPLOAD_SIZE_BYTES = 1024 * 1024 * 1024 // 1 GB
export const MAX_UPLOAD_SIZE_LABEL = '1 GB'
export const MAX_SOURCE_FILES = 25000
export const MAX_SOURCE_FILE_SIZE_LABEL = '95 MB'

export const ACCEPTED_ZIP_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
  'application/octet-stream',
])

export const formatFileSize = (bytes) => {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—'
  }
  if (bytes === 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`

  const kb = bytes / 1024
  if (kb < 1024) {
    return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`
  }

  const mb = kb / 1024
  if (mb < 1024) {
    return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`
  }

  const gb = mb / 1024
  return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`
}

/**
 * Preliminary client-side ZIP validation mirroring backend/utils/fileValidator.js.
 * Does NOT extract or inspect ZIP contents; server-side validation remains authoritative.
 */
export const validateZipFile = (file, serverLimits = null) => {
  const maxBytes =
    typeof serverLimits?.maxUploadSizeBytes === 'number' &&
    serverLimits.maxUploadSizeBytes > 0
      ? serverLimits.maxUploadSizeBytes
      : MAX_UPLOAD_SIZE_BYTES
  const maxLabel =
    typeof serverLimits?.maxUploadSizeLabel === 'string' &&
    serverLimits.maxUploadSizeLabel.trim()
      ? serverLimits.maxUploadSizeLabel.trim()
      : formatFileSize(maxBytes)
  if (!file) {
    return {
      valid: false,
      code: 'MISSING_FILE',
      message: 'Please select a .zip archive to continue.',
    }
  }

  const name = typeof file.name === 'string' ? file.name.trim() : ''
  if (!name.toLowerCase().endsWith('.zip')) {
    return {
      valid: false,
      code: 'UNSUPPORTED_FILE_TYPE',
      message: 'Only .zip archive files are supported. Please select a valid ZIP file.',
    }
  }

  const mime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : ''
  if (mime && !ACCEPTED_ZIP_MIME_TYPES.has(mime)) {
    return {
      valid: false,
      code: 'UNSUPPORTED_MIME_TYPE',
      message: 'Unsupported file format. Please choose a standard .zip archive.',
    }
  }

  if (typeof file.size !== 'number' || file.size <= 0) {
    return {
      valid: false,
      code: 'EMPTY_FILE',
      message: 'The selected ZIP file is empty. Please choose a file containing your project.',
    }
  }

  if (file.size < 4) {
    return {
      valid: false,
      code: 'INVALID_ZIP',
      message: 'The selected file is too small to be a valid ZIP archive.',
    }
  }

  if (file.size > maxBytes) {
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      message: `The selected ZIP file (${formatFileSize(file.size)}) exceeds the ${maxLabel} limit.`,
    }
  }

  return { valid: true }
}

/**
 * Suggests a repository-safe project name from a ZIP filename.
 * Matches backend isValidRepoName() rules: /^[a-zA-Z0-9._-]{1,100}$/,
 * cannot be '.', '..', or end with '.git'.
 */
export const suggestProjectNameFromFilename = (filename) => {
  if (typeof filename !== 'string') return ''

  const withoutExt = filename.trim().replace(/\.zip$/i, '')
  let normalized = withoutExt
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 100)

  if (normalized.toLowerCase().endsWith('.git')) {
    normalized = normalized.slice(0, -4).replace(/[-.]+$/g, '')
  }

  if (normalized === '.' || normalized === '..') {
    return ''
  }

  return normalized
}

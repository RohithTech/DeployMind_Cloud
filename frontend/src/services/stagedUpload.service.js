import { api } from '@/services/api'

export const STAGED_STATUS_LABELS = Object.freeze({
  uploaded: 'Preparing',
  analysis_queued: 'Queued',
  analyzing: 'Analysing project',
  ready: 'Ready for review',
  analysis_failed: 'Analysis failed',
  repository_queued: 'Queued',
  consuming: 'Preparing project',
  consumed: 'Project ready',
  retryable_failed: 'Action required',
  failed: 'Operation failed',
  expired: 'Expired',
  cancelled: 'Cancelled',
})

export const isStagedStatusActive = (status) =>
  ['uploaded', 'analysis_queued', 'analyzing', 'repository_queued', 'consuming'].includes(status)

export const isStagedStatusQueued = (status) =>
  ['uploaded', 'analysis_queued', 'repository_queued'].includes(status)

export const submitProjectAnalysis = async (file, { onUploadProgress } = {}) => {
  const formData = new FormData()
  formData.append('file', file)

  const response = await api.post('/projects/staged/analyze', formData, {
    timeout: 120000,
    onUploadProgress: (event) => {
      if (typeof onUploadProgress === 'function' && event.total) {
        const percent = Math.min(100, Math.round((event.loaded * 100) / event.total))
        onUploadProgress(percent)
      }
    },
  })
  return response.data
}

export const getStagedOperations = async ({ limit = 20 } = {}) => {
  const response = await api.get('/projects/staged', { params: { limit } })
  return response.data
}

export const getStagedOperationStatus = async (uploadId) => {
  const response = await api.get(`/projects/staged/${encodeURIComponent(uploadId)}/status`)
  return response.data
}

export const getStagedAnalysisResult = async (uploadId) => {
  const response = await api.get(`/projects/staged/${encodeURIComponent(uploadId)}/analysis`)
  return response.data
}

export const submitRepositoryCreation = async (uploadId, config) => {
  const response = await api.post(
    `/projects/staged/${encodeURIComponent(uploadId)}/create-repository`,
    config
  )
  return response.data
}

export const getStagedCreationResult = async (uploadId) => {
  const response = await api.get(`/projects/staged/${encodeURIComponent(uploadId)}/result`)
  return response.data
}

export const retryStagedOperation = async (uploadId) => {
  const response = await api.post(`/projects/staged/${encodeURIComponent(uploadId)}/retry`)
  return response.data
}

export const cancelStagedOperation = async (uploadId) => {
  const response = await api.post(`/projects/staged/${encodeURIComponent(uploadId)}/cancel`)
  return response.data
}

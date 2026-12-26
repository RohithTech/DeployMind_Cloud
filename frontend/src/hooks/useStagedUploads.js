import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '@/store/authStore'
import {
  submitProjectAnalysis,
  getStagedOperations,
  getStagedOperationStatus,
  getStagedAnalysisResult,
  submitRepositoryCreation,
  getStagedCreationResult,
  retryStagedOperation,
  cancelStagedOperation,
  isStagedStatusActive,
  isStagedStatusQueued,
} from '@/services/stagedUpload.service'

export const useStagedOperations = ({ limit = 20 } = {}) => {
  const userId = useAuthStore((s) => s.user?.id)
  const authStatus = useAuthStore((s) => s.authStatus)

  return useQuery({
    queryKey: ['staged-operations', userId],
    queryFn: () => getStagedOperations({ limit }),
    enabled: Boolean(userId && authStatus === 'authenticated'),
    refetchInterval: (query) => {
      const ops = query.state.data?.operations || []
      const hasActive = ops.some((op) => isStagedStatusActive(op.status))
      return hasActive ? 5000 : false
    },
    refetchIntervalInBackground: false,
  })
}

export const useStagedOperationStatus = (uploadId) => {
  const userId = useAuthStore((s) => s.user?.id)
  const authStatus = useAuthStore((s) => s.authStatus)

  return useQuery({
    queryKey: ['staged-status', userId, uploadId],
    queryFn: () => getStagedOperationStatus(uploadId),
    enabled: Boolean(userId && authStatus === 'authenticated' && uploadId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      if (!status) return 3000
      if (isStagedStatusQueued(status)) return 5000
      if (isStagedStatusActive(status)) return 3000
      return false
    },
    refetchIntervalInBackground: false,
  })
}

export const useStagedAnalysisResult = (uploadId, enabled = false) => {
  const userId = useAuthStore((s) => s.user?.id)
  const authStatus = useAuthStore((s) => s.authStatus)

  return useQuery({
    queryKey: ['staged-analysis', userId, uploadId],
    queryFn: () => getStagedAnalysisResult(uploadId),
    enabled: Boolean(userId && authStatus === 'authenticated' && uploadId && enabled),
    staleTime: Infinity,
  })
}

export const useStagedCreationResult = (uploadId, enabled = false) => {
  const userId = useAuthStore((s) => s.user?.id)
  const authStatus = useAuthStore((s) => s.authStatus)

  return useQuery({
    queryKey: ['staged-result', userId, uploadId],
    queryFn: () => getStagedCreationResult(uploadId),
    enabled: Boolean(userId && authStatus === 'authenticated' && uploadId && enabled),
    staleTime: Infinity,
  })
}

export const useSubmitProjectAnalysis = () => {
  const queryClient = useQueryClient()
  const userId = useAuthStore((s) => s.user?.id)

  return useMutation({
    mutationFn: ({ file, onUploadProgress }) =>
      submitProjectAnalysis(file, { onUploadProgress }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staged-operations', userId] })
    },
  })
}

export const useSubmitRepositoryCreation = () => {
  const queryClient = useQueryClient()
  const userId = useAuthStore((s) => s.user?.id)

  return useMutation({
    mutationFn: ({ uploadId, config }) => submitRepositoryCreation(uploadId, config),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['staged-status', userId, variables.uploadId] })
      queryClient.invalidateQueries({ queryKey: ['staged-operations', userId] })
    },
  })
}

export const useCancelStagedOperation = () => {
  const queryClient = useQueryClient()
  const userId = useAuthStore((s) => s.user?.id)

  return useMutation({
    mutationFn: (uploadId) => cancelStagedOperation(uploadId),
    onSuccess: (_data, uploadId) => {
      queryClient.invalidateQueries({ queryKey: ['staged-status', userId, uploadId] })
      queryClient.invalidateQueries({ queryKey: ['staged-operations', userId] })
    },
  })
}

export const useRetryStagedOperation = () => {
  const queryClient = useQueryClient()
  const userId = useAuthStore((s) => s.user?.id)

  return useMutation({
    mutationFn: (uploadId) => retryStagedOperation(uploadId),
    onSuccess: (_data, uploadId) => {
      queryClient.invalidateQueries({ queryKey: ['staged-status', userId, uploadId] })
      queryClient.invalidateQueries({ queryKey: ['staged-operations', userId] })
    },
  })
}

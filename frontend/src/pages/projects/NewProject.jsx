import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertCircle,
  ArrowLeft,
  RefreshCw,
  SearchCode,
} from 'lucide-react'
import { AnalysisProgress } from '@/components/projects/new/AnalysisProgress'
import { AnalysisResult } from '@/components/projects/new/AnalysisResult'
import { CreateProjectProgress } from '@/components/projects/new/CreateProjectProgress'
import { ProjectConfiguration } from '@/components/projects/new/ProjectConfiguration'
import { ProjectCreatedSuccess } from '@/components/projects/new/ProjectCreatedSuccess'
import { ProjectStepper } from '@/components/projects/new/ProjectStepper'
import { SelectedFileCard } from '@/components/projects/new/SelectedFileCard'
import { UploadGuidelines } from '@/components/projects/new/UploadGuidelines'
import { ZipUploadZone } from '@/components/projects/new/ZipUploadZone'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAuth } from '@/hooks/useAuth'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import {
  useStagedOperationStatus,
  useStagedAnalysisResult,
  useStagedCreationResult,
  useSubmitProjectAnalysis,
  useSubmitRepositoryCreation,
  useRetryStagedOperation,
} from '@/hooks/useStagedUploads'
import { useNotificationStore } from '@/store/notificationStore'
import {
  analyzeProject,
  buildConfigDiff,
  cancelStagedProjectUpload,
  getProjects,
  updateProject,
  uploadProject,
} from '@/services/project.service'
import {
  suggestProjectNameFromFilename,
  validateZipFile,
} from '@/utils/fileFormat'
import {
  buildConfigSchema,
  newProjectSchema,
  projectDescriptionSchema,
} from '@/validations/project.schema'

const toEditableBuildConfig = (analysisResult) => {
  const cfg = analysisResult?.configuration || {}
  const clean = (value) => {
    if (typeof value !== 'string') return ''
    const trimmed = value.trim()
    if (!trimmed || /^none(?:\s+required)?$/i.test(trimmed)) return ''
    return trimmed
  }

  return {
    packageManager: clean(analysisResult?.packageManager),
    rootDirectory:
      clean(analysisResult?.rootDirectory) === '.'
        ? ''
        : clean(analysisResult?.rootDirectory),
    installCommand: clean(cfg.installCommand),
    buildCommand: clean(cfg.buildCommand),
    startCommand: clean(cfg.startCommand),
    outputDir: clean(cfg.outputDir),
    runtimeVersion: clean(analysisResult?.runtimeVersion),
  }
}

export const NewProject = ({ onContinueToDeploy }) => {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const resumeUploadId = searchParams.get('uploadId')
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const prefersReducedMotion = useReducedMotion()
  const replaceInputRef = useRef(null)
  const abortControllerRef = useRef(null)
  const requestIdRef = useRef(0)
  const createInFlightRef = useRef(false)
  const allowNavigationRef = useRef(false)
  const syncingUploadIdRef = useRef(null)

  // Kept strictly in React memory — never written to storage or URL params
  const [selectedFile, setSelectedFile] = useState(null)
  const [fileError, setFileError] = useState(null)
  const [currentStep, setCurrentStep] = useState(0) // 0 Upload | 1 Review | 2 Configure
  const [analysisStatus, setAnalysisStatus] = useState('idle') // 'idle' | 'analyzing' | 'success' | 'error'
  const [analysisResult, setAnalysisResult] = useState(null)
  const [analysisError, setAnalysisError] = useState(null)
  const [uploadPercent, setUploadPercent] = useState(null)
  const [stagedUploadId, setStagedUploadId] = useState(resumeUploadId || null)
  const [stagedUploadExpiresAt, setStagedUploadExpiresAt] = useState(null)
  const [repoAccepted, setRepoAccepted] = useState(false)

  const submitAnalysisMutation = useSubmitProjectAnalysis()
  const submitRepoMutation = useSubmitRepositoryCreation()
  const retryMutation = useRetryStagedOperation()
  const statusQuery = useStagedOperationStatus(stagedUploadId)
  const polledStatus = statusQuery.data?.status || null
  const analysisResultQuery = useStagedAnalysisResult(
    stagedUploadId,
    Boolean(stagedUploadId && polledStatus === 'ready')
  )
  const creationResultQuery = useStagedCreationResult(
    stagedUploadId,
    Boolean(stagedUploadId && polledStatus === 'consumed')
  )

  useEffect(() => {
    if (!stagedUploadId || !polledStatus) return

    if (['uploaded', 'analysis_queued', 'analyzing'].includes(polledStatus)) {
      setCurrentStep(1)
      setAnalysisStatus('analyzing')
      return
    }

    if (polledStatus === 'ready' && analysisResultQuery.data) {
      const data = analysisResultQuery.data
      const defaults = toEditableBuildConfig(data)
      setAnalysisResult(data)
      setDetectedBuildDefaults(defaults)
      setBuildConfigValues(defaults)
      if (!hasManualNameEdit && !projectName) {
        const inferredName =
          data.configuration?.projectName ||
          (typeof data.uploadedZipFilename === 'string'
            ? data.uploadedZipFilename.replace(/\.zip$/i, '')
            : '')
        if (inferredName) {
          setProjectName(inferredName)
        }
      }
      setAnalysisStatus('success')
      setCurrentStep((prev) => (prev === 0 ? 1 : prev))
      return
    }

    if (['analysis_failed', 'failed', 'expired', 'cancelled'].includes(polledStatus)) {
      setAnalysisStatus('error')
      setAnalysisError({
        message: statusQuery.data?.lastError || `Operation ${polledStatus}.`,
        status: polledStatus,
        retryEligible: Boolean(statusQuery.data?.retryEligible),
      })
      return
    }

    if (['repository_queued', 'consuming'].includes(polledStatus)) {
      setCurrentStep(2)
      setRepoAccepted(true)
      setCreateStatus('creating')
      setCreateStage('creating')
      return
    }

    if (
      currentStep === 2 &&
      ['retryable_failed', 'failed', 'expired', 'cancelled'].includes(polledStatus)
    ) {
      setRepoAccepted(false)
      setCreateStatus('error')
      setUploadError({
        message: statusQuery.data?.lastError || `Project creation ${polledStatus}.`,
        status: polledStatus,
        retryEligible: Boolean(statusQuery.data?.retryEligible),
      })
      return
    }

    if (polledStatus === 'consumed' && creationResultQuery.data) {
      const resData = creationResultQuery.data
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      queryClient.invalidateQueries({ queryKey: ['staged-operations', user?.id] })
      setCreatedProject({
        projectId: resData.projectId,
        name:
          resData.configuration?.projectName ||
          projectName ||
          'Project',
        detectedFramework: resData.detectedFramework || null,
        visibility: resData.configuration?.visibility || 'private',
        repositoryId: resData.result?.repositoryId || null,
        repositoryUrl: resData.result?.repositoryUrl || null,
        defaultBranch: resData.configuration?.defaultBranch || 'main',
        commitSha: resData.commitSha || null,
        latestVersionNumber: 1,
      })
      setCurrentStep(2)
      setRepoAccepted(true)
      setCreateStatus('success')
      setCreateUploadPercent(100)
    }
  }, [
    stagedUploadId,
    polledStatus,
    currentStep,
    statusQuery.data,
    analysisResultQuery.data,
    creationResultQuery.data,
    queryClient,
    user?.id,
  ])

  // Step 3 (Project Settings & Creation) state — kept strictly in memory
  const [projectName, setProjectName] = useState('')
  const [hasManualNameEdit, setHasManualNameEdit] = useState(false)
  const [visibility, setVisibility] = useState('private')
  const [description, setDescription] = useState('')
  const [publicAcknowledged, setPublicAcknowledged] = useState(false)
  const [buildConfigValues, setBuildConfigValues] = useState(() =>
    toEditableBuildConfig(null)
  )
  const [detectedBuildDefaults, setDetectedBuildDefaults] = useState(() =>
    toEditableBuildConfig(null)
  )
  const [configErrors, setConfigErrors] = useState({})
  const [buildConfigErrors, setBuildConfigErrors] = useState({})
  const [createStatus, setCreateStatus] = useState('idle') // 'idle' | 'creating' | 'success' | 'error'
  const [createStage, setCreateStage] = useState('creating') // 'uploading' | 'creating' | 'saving_settings'
  const [createUploadPercent, setCreateUploadPercent] = useState(null)
  const [uploadError, setUploadError] = useState(null)
  const [createdProject, setCreatedProject] = useState(null)
  const [pendingPatchDiff, setPendingPatchDiff] = useState(null)
  const [configSaveError, setConfigSaveError] = useState(null)
  const [isRetryingConfig, setIsRetryingConfig] = useState(false)
  const [isCheckingExisting, setIsCheckingExisting] = useState(false)
  const [reconciliationNote, setReconciliationNote] = useState(null)

  const abortActiveAnalysis = useCallback(() => {
    requestIdRef.current += 1
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
  }, [])

  // Clean up any in-flight analysis request on unmount (including logout/navigation)
  useEffect(() => {
    return () => {
      abortActiveAnalysis()
    }
  }, [abortActiveAnalysis])

  const resetCreationState = useCallback(() => {
    setCreateStatus('idle')
    setCreateStage('creating')
    setCreateUploadPercent(null)
    setUploadError(null)
    setCreatedProject(null)
    setPendingPatchDiff(null)
    setConfigSaveError(null)
    setConfigErrors({})
    setBuildConfigErrors({})
    setReconciliationNote(null)
    setPublicAcknowledged(false)
  }, [])

  const resetAnalysisState = useCallback(() => {
    abortActiveAnalysis()
    setAnalysisStatus('idle')
    setAnalysisResult(null)
    setAnalysisError(null)
    setUploadPercent(null)
    setStagedUploadId(null)
    setStagedUploadExpiresAt(null)
    setCurrentStep(0)
    const emptyCfg = toEditableBuildConfig(null)
    setBuildConfigValues(emptyCfg)
    setDetectedBuildDefaults(emptyCfg)
    resetCreationState()
  }, [abortActiveAnalysis, resetCreationState])

  const isBuildConfigModified =
    buildConfigDiff(buildConfigValues, detectedBuildDefaults) !== null

  const isFullySaved =
    (createStatus === 'success' && !configSaveError) ||
    polledStatus === 'consumed'

  const hasUnsavedConfigEdits = Boolean(
    configSaveError ||
      description.trim() ||
      hasManualNameEdit ||
      visibility !== 'private' ||
      isBuildConfigModified
  )

  const isDurablyAcceptedBackgroundOp = Boolean(
    stagedUploadId &&
      [
        'uploaded',
        'analysis_queued',
        'analyzing',
        'repository_queued',
        'consuming',
      ].includes(polledStatus || (analysisStatus === 'analyzing' ? 'analysis_queued' : ''))
  )

  const isPreAcceptanceLocalWork = Boolean(
    !stagedUploadId &&
      (selectedFile ||
        analysisResult ||
        analysisStatus === 'analyzing' ||
        createStatus === 'creating' ||
        uploadError)
  )

  const hasUnsavedWork =
    !isFullySaved &&
    (isPreAcceptanceLocalWork ||
      (hasUnsavedConfigEdits && !isDurablyAcceptedBackgroundOp))

  const allowInternalUploadIdSync = useCallback(
    ({ currentLocation, nextLocation }) => {
      if (currentLocation.pathname !== nextLocation.pathname) return false
      const nextParams = new URLSearchParams(nextLocation.search)
      const nextUploadId = nextParams.get('uploadId')
      if (!nextUploadId) return false
      if (syncingUploadIdRef.current && nextUploadId === syncingUploadIdRef.current) {
        syncingUploadIdRef.current = null
        return true
      }
      return Boolean(stagedUploadId && nextUploadId === stagedUploadId)
    },
    [stagedUploadId]
  )

  const { isBlocked, stayHere, leavePage } = useUnsavedChanges({
    isDirty: hasUnsavedWork,
    allowNavigationRef,
    shouldBypass: allowInternalUploadIdSync,
  })

  const handleConfirmLeave = () => {
    abortActiveAnalysis()
    leavePage()
  }

  const handleFileSelect = (file) => {
    // Selecting a different ZIP clears prior analysis & config state and resets stepper
    if (stagedUploadId) {
      cancelStagedProjectUpload(stagedUploadId)
    }
    resetAnalysisState()
    setSelectedFile(file)
    setFileError(null)

    if (!hasManualNameEdit) {
      const suggested = suggestProjectNameFromFilename(file.name)
      if (suggested) {
        setProjectName(suggested)
      }
    }
  }

  const handleRemoveFile = () => {
    if (stagedUploadId) {
      cancelStagedProjectUpload(stagedUploadId)
    }
    resetAnalysisState()
    setSelectedFile(null)
    setFileError(null)
    if (replaceInputRef.current) {
      replaceInputRef.current.value = ''
    }
  }

  const handleReplaceClick = () => {
    replaceInputRef.current?.click()
  }

  const handleReplaceInputChange = (event) => {
    const files = event.target.files
    event.target.value = ''
    if (!files || files.length === 0) return

    if (files.length > 1) {
      setFileError('Please select only one ZIP archive at a time.')
      return
    }

    const candidate = files[0]
    const validation = validateZipFile(candidate)
    if (!validation.valid) {
      setFileError(validation.message)
      return
    }

    handleFileSelect(candidate)
  }

  const runAnalysis = async (fileToAnalyze) => {
    if (!fileToAnalyze || analysisStatus === 'analyzing') return

    const fileCheck = validateZipFile(fileToAnalyze)
    if (!fileCheck.valid) {
      setFileError(fileCheck.message)
      setCurrentStep(0)
      return
    }

    abortActiveAnalysis()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const currentRequestId = requestIdRef.current

    setCurrentStep(1)
    setAnalysisStatus('analyzing')
    setAnalysisResult(null)
    setAnalysisError(null)
    setUploadPercent(0)
    resetCreationState()

    try {
      const accepted = await submitAnalysisMutation.mutateAsync({
        file: fileToAnalyze,
        onUploadProgress: (pct) => {
          if (requestIdRef.current !== currentRequestId) return
          setUploadPercent(pct)
        },
      })

      if (requestIdRef.current !== currentRequestId) return

      abortControllerRef.current = null
      if (accepted?.uploadId) {
        syncingUploadIdRef.current = accepted.uploadId
        setUploadPercent(100)
        setStagedUploadId(accepted.uploadId)
        setSearchParams({ uploadId: accepted.uploadId }, { replace: true })
        setAnalysisStatus('analyzing')
        setCurrentStep(1)
        return
      }
      const defaults = toEditableBuildConfig(accepted)
      setUploadPercent(100)
      setAnalysisResult(accepted)
      setStagedUploadId(accepted.uploadId || null)
      setStagedUploadExpiresAt(accepted.expiresAt || null)
      setDetectedBuildDefaults(defaults)
      setBuildConfigValues(defaults)
      setAnalysisStatus('success')
      setCurrentStep(1)
    } catch (error) {
      if (requestIdRef.current !== currentRequestId || error?.canceled) {
        return
      }

      abortControllerRef.current = null
      setUploadPercent(null)
      setAnalysisError(error)
      setAnalysisStatus('error')
      setCurrentStep(1)
    }
  }

  const handleCancelAnalysis = () => {
    abortActiveAnalysis()
    setAnalysisStatus('idle')
    setAnalysisError(null)
    setUploadPercent(null)
    setCurrentStep(0)
  }

  const handleBackToUpload = () => {
    abortActiveAnalysis()
    setCurrentStep(0)
    if (analysisStatus === 'analyzing') {
      setAnalysisStatus('idle')
      setUploadPercent(null)
    }
  }

  const handleContinueToConfiguration = () => {
    if (!analysisResult || (!selectedFile && !stagedUploadId)) return
    setUploadError(null)
    setReconciliationNote(null)
    setConfigErrors({})
    setBuildConfigErrors({})
    setCurrentStep(2)
  }

  const handleBackToAnalysis = () => {
    if (createStatus === 'creating') return
    setCurrentStep(1)
  }

  const handleVisibilityUpdate = (value) => {
    setVisibility(value)
    if (value !== 'public') {
      setPublicAcknowledged(false)
      setConfigErrors((prev) => ({ ...prev, publicAck: undefined }))
    }
  }

  const handleBuildConfigChange = (field, value) => {
    setBuildConfigValues((prev) => ({ ...prev, [field]: value }))
    setBuildConfigErrors((prev) => ({ ...prev, [field]: undefined }))
  }

  const handleResetBuildConfig = () => {
    setBuildConfigValues(detectedBuildDefaults)
    setBuildConfigErrors({})
  }

  const invalidateUserProjectQueries = () => {
    queryClient.invalidateQueries({
      queryKey: ['projects', user?.id ?? null],
    })
  }

  const validateConfigurationBeforeUpload = () => {
    const nextConfigErrors = {}
    const nextBuildErrors = {}

    if (
      stagedUploadId &&
      stagedUploadExpiresAt &&
      Date.parse(stagedUploadExpiresAt) <= Date.now()
    ) {
      setUploadError({
        code: 'STAGED_UPLOAD_EXPIRED',
        message:
          'Your temporary project files have expired. Please select your ZIP file again to continue.',
      })
      return {
        valid: false,
        reason: 'Your temporary project files have expired.',
      }
    }

    if (!selectedFile && !stagedUploadId) {
      return { valid: false, reason: 'Original ZIP file is no longer selected.' }
    }

    if (!analysisResult) {
      return { valid: false, reason: 'Please analyse your ZIP archive first.' }
    }

    const basicCheck = newProjectSchema.safeParse({
      name: projectName,
      visibility,
    })
    if (!basicCheck.success) {
      for (const issue of basicCheck.error.issues) {
        if (issue.path[0] === 'name') nextConfigErrors.name = issue.message
        if (issue.path[0] === 'visibility') {
          nextConfigErrors.visibility = issue.message
        }
      }
    }

    const descCheck = projectDescriptionSchema.safeParse(description)
    if (!descCheck.success) {
      nextConfigErrors.description = descCheck.error.issues[0]?.message
    }

    if (visibility === 'public' && !publicAcknowledged) {
      nextConfigErrors.publicAck =
        'Confirm that you understand public repositories are visible to everyone.'
    }

    const buildCheck = buildConfigSchema.safeParse(buildConfigValues)
    if (!buildCheck.success) {
      for (const issue of buildCheck.error.issues) {
        const key = issue.path[0]
        if (key && !nextBuildErrors[key]) {
          nextBuildErrors[key] = issue.message
        }
      }
    }

    setConfigErrors(nextConfigErrors)
    setBuildConfigErrors(nextBuildErrors)

    const valid =
      Object.keys(nextConfigErrors).length === 0 &&
      Object.keys(nextBuildErrors).length === 0

    return {
      valid,
      cleaned: valid
        ? {
            name: basicCheck.data.name,
            visibility: basicCheck.data.visibility,
            description: descCheck.data.trim(),
            buildConfig: buildCheck.data,
          }
        : null,
    }
  }

  const executeProjectCreation = async ({ retryOptions = null } = {}) => {
    if (createInFlightRef.current) return

    const validation = validateConfigurationBeforeUpload()
    if (!validation.valid) {
      if (validation.reason) {
        setUploadError({
          code: 'VALIDATION_FAILED',
          message: validation.reason,
        })
      }
      return
    }

    createInFlightRef.current = true
    setCreateStatus('creating')
    setCreateStage(stagedUploadId ? 'creating' : 'uploading')
    setCreateUploadPercent(stagedUploadId ? null : 0)
    setUploadError(null)
    setReconciliationNote(null)
    setConfigSaveError(null)
    setPendingPatchDiff(null)

    try {
      if (stagedUploadId) {
        await submitRepoMutation.mutateAsync({
          uploadId: stagedUploadId,
          config: {
            projectName: validation.cleaned.name,
            visibility: validation.cleaned.visibility,
            description: validation.cleaned.description,
            publicRepoAcknowledged: publicAcknowledged,
            ...(validation.cleaned.buildConfig || {}),
          },
        })
        setRepoAccepted(true)
        setCreateStatus('creating')
        setCreateStage('creating')
        setCreateUploadPercent(100)
        return
      }

      const uploaded = await uploadProject(
        {
          ...(stagedUploadId ? { uploadId: stagedUploadId } : { file: selectedFile }),
          name: validation.cleaned.name,
          visibility: validation.cleaned.visibility,
          description: validation.cleaned.description,
          buildConfig: validation.cleaned.buildConfig,
          ...(retryOptions?.projectId ? { projectId: retryOptions.projectId } : {}),
          ...(retryOptions?.retryToken
            ? { retryToken: retryOptions.retryToken }
            : {}),
        },
        {
          onUploadProgress: (progressEvent) => {
            if (
              typeof progressEvent?.total === 'number' &&
              progressEvent.total > 0
            ) {
              const pct = Math.min(
                100,
                Math.round((progressEvent.loaded * 100) / progressEvent.total)
              )
              setCreateUploadPercent(pct)
              setCreateStage(pct < 100 ? 'uploading' : 'creating')
            } else {
              setCreateUploadPercent(null)
              setCreateStage('creating')
            }
          },
        }
      )

      setCreateUploadPercent(100)

      // Check if user edited supported buildConfig fields relative to persisted record
      const patchDiff = buildConfigDiff(
        validation.cleaned.buildConfig,
        uploaded.buildConfig
      )

      let finalProject = uploaded
      let patchFailed = false
      if (patchDiff) {
        setCreateStage('saving_settings')
        try {
          const updated = await updateProject(uploaded.projectId, {
            buildConfig: patchDiff,
          })
          finalProject = {
            ...uploaded,
            buildConfig: updated.buildConfig || uploaded.buildConfig,
            detectedFramework:
              updated.detectedFramework ?? uploaded.detectedFramework,
          }
        } catch (patchErr) {
          patchFailed = true
          setPendingPatchDiff(patchDiff)
          setConfigSaveError(
            patchErr?.message ||
              'Custom build configuration could not be saved.'
          )
        }
      }

      setCreatedProject(finalProject)
      setCreateStatus('success')
      setCreateStage('creating')
      setStagedUploadId(null)
      setStagedUploadExpiresAt(null)
      invalidateUserProjectQueries()

      if (finalProject?.id && user?.id) {
        useNotificationStore.getState().addNotification({
          userId: user.id,
          type: 'project_created',
          severity: 'success',
          title: 'Project created',
          message: `${finalProject.name || 'Your project'} is ready for publishing.`,
          projectId: finalProject.id,
          target: `/projects/${encodeURIComponent(finalProject.id)}`,
          dedupeKey: `project:${finalProject.id}:created`,
        })
      }

      // Release the original ZIP File from memory once upload and config save are confirmed
      if (!patchFailed) {
        setSelectedFile(null)
      }
    } catch (error) {
      setUploadError(error)
      setCreateStatus('error')
      setCreateStage('creating')
      setCreateUploadPercent(null)
      if (error?.repositoryPreserved) {
        invalidateUserProjectQueries()
      }
    } finally {
      createInFlightRef.current = false
    }
  }

  const handleRetryConfigSave = async () => {
    if (!createdProject?.projectId || !pendingPatchDiff || isRetryingConfig) {
      return
    }
    setIsRetryingConfig(true)
    try {
      const updated = await updateProject(createdProject.projectId, {
        buildConfig: pendingPatchDiff,
      })
      setCreatedProject((prev) => ({
        ...prev,
        buildConfig: updated.buildConfig || prev?.buildConfig,
      }))
      setPendingPatchDiff(null)
      setConfigSaveError(null)
      setSelectedFile(null)
      invalidateUserProjectQueries()
    } catch (error) {
      setConfigSaveError(
        error?.message || 'Still unable to save custom build configuration.'
      )
    } finally {
      setIsRetryingConfig(false)
    }
  }

  const handleCheckExistingProjects = async () => {
    const candidateName = String(projectName || '').trim()
    if (!candidateName || isCheckingExisting) return
    setIsCheckingExisting(true)
    setReconciliationNote(null)
    try {
      const result = await getProjects({
        page: 1,
        limit: 5,
        search: candidateName,
        sortBy: 'updatedAt',
        sortOrder: 'desc',
      })
      const match = result.projects.find(
        (p) =>
          typeof p.name === 'string' &&
          p.name.toLowerCase() === candidateName.toLowerCase()
      )
      if (match) {
        invalidateUserProjectQueries()
        setReconciliationNote(
          `Found existing project "${match.name}" (status: ${match.status}). Open View Projects to verify before uploading again.`
        )
      } else {
        setReconciliationNote(
          `No project named "${candidateName}" was found in your workspace yet. You can safely check View Projects or start over with a new upload.`
        )
      }
    } catch (err) {
      setReconciliationNote(
        err?.message || 'Unable to check existing projects right now.'
      )
    } finally {
      setIsCheckingExisting(false)
    }
  }

  const handleCancelClick = () => {
    // When unsaved work exists, useUnsavedChanges shows the single unified dialog
    if (stagedUploadId) {
      cancelStagedProjectUpload(stagedUploadId)
    }
    navigate('/projects')
  }

  const handleFormSubmit = (event) => {
    event.preventDefault()
    if (!selectedFile) {
      setFileError('Please select a project ZIP file before continuing.')
      return
    }
    runAnalysis(selectedFile)
  }

  const completedSteps =
    currentStep === 2 && isFullySaved
      ? [0, 1, 2]
      : currentStep === 2
        ? [0, 1]
        : currentStep === 1 && analysisStatus === 'success'
          ? [0, 1]
          : currentStep === 1
            ? [0]
            : []

  const isAuthError =
    analysisError &&
    (analysisError.status === 401 || analysisError.status === 403)
  const canRetryAnalysis = Boolean(selectedFile && !isAuthError)

  const pageHeader =
    currentStep === 2
      ? createStatus === 'creating'
        ? {
            title: 'Creating your project',
            subtitle: 'Please keep this page open while your project is saved.',
          }
        : createStatus === 'success'
          ? {
              title: 'Project ready',
              subtitle: 'Your project has been saved to your workspace.',
            }
          : {
              title: 'Review your project settings',
              subtitle:
                "We've prepared the recommended settings. You can change them before creating your project.",
            }
      : currentStep === 1
        ? {
            title: 'Review your project',
            subtitle:
              analysisStatus === 'analyzing'
                ? 'Please wait while we inspect your ZIP archive.'
                : analysisStatus === 'success'
                  ? 'Confirm what we found before choosing your project settings.'
                  : 'Something went wrong while analysing your ZIP archive.',
          }
        : {
            title: 'Upload your project',
            subtitle:
              "Choose your project ZIP file and we'll detect the technology and settings automatically.",
          }

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="mx-auto w-full max-w-[1440px] space-y-5"
    >
      <header className="min-w-0">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[26px]">
          {pageHeader.title}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {pageHeader.subtitle}
        </p>
      </header>

      <ProjectStepper
        currentStep={currentStep}
        completedSteps={completedSteps}
      />

      {currentStep === 2 ? (
        createStatus === 'creating' ? (
          <CreateProjectProgress
            file={selectedFile}
            projectName={projectName}
            uploadPercent={createUploadPercent}
            stage={createStage}
            technology={
              analysisResult?.framework ||
              analysisResult?.detectedFramework ||
              null
            }
            isAccepted={Boolean(
              repoAccepted ||
                (stagedUploadId &&
                  ['repository_queued', 'consuming', 'consumed'].includes(polledStatus))
            )}
            processingStatus={polledStatus}
            processingStage={statusQuery.data?.processingStage || null}
            processingProgress={statusQuery.data?.progress ?? 0}
            operationId={stagedUploadId}
            onGoToDashboard={() => navigate('/dashboard')}
          />
        ) : createStatus === 'success' && createdProject ? (
          <ProjectCreatedSuccess
            project={createdProject}
            configSaveError={configSaveError}
            isRetryingConfig={isRetryingConfig}
            onRetryConfigSave={
              pendingPatchDiff ? handleRetryConfigSave : undefined
            }
            onContinueToDeploy={
              !configSaveError && createdProject.projectId
                ? () => {
                    allowNavigationRef.current = true
                    setSelectedFile(null)
                    if (typeof onContinueToDeploy === 'function') {
                      onContinueToDeploy({
                        project: createdProject,
                        analysisResult,
                      })
                    } else {
                      navigate(
                        `/projects/${encodeURIComponent(createdProject.projectId)}/deploy`,
                        { state: { fromWizard: true } }
                      )
                    }
                  }
                : undefined
            }
          />
        ) : (
          <ProjectConfiguration
            file={selectedFile}
            analysisResult={analysisResult}
            projectName={projectName}
            onProjectNameChange={(val) => {
              setHasManualNameEdit(true)
              setProjectName(val)
              setConfigErrors((prev) => ({ ...prev, name: undefined }))
            }}
            description={description}
            onDescriptionChange={(val) => {
              setDescription(val)
              setConfigErrors((prev) => ({ ...prev, description: undefined }))
            }}
            visibility={visibility}
            onVisibilityChange={handleVisibilityUpdate}
            publicAcknowledged={publicAcknowledged}
            onPublicAcknowledgedChange={(checked) => {
              setPublicAcknowledged(checked)
              setConfigErrors((prev) => ({ ...prev, publicAck: undefined }))
            }}
            buildConfigValues={buildConfigValues}
            buildConfigErrors={buildConfigErrors}
            isBuildConfigModified={isBuildConfigModified}
            onBuildConfigChange={handleBuildConfigChange}
            onResetBuildConfig={handleResetBuildConfig}
            validationErrors={configErrors}
            uploadError={uploadError}
            isSubmitting={createStatus === 'creating'}
            isCheckingExisting={isCheckingExisting}
            reconciliationNote={reconciliationNote}
            onBackToAnalysis={handleBackToAnalysis}
            onCreateProject={() => executeProjectCreation()}
            onSelectZipAgain={() => {
              if (stagedUploadId) {
                cancelStagedProjectUpload(stagedUploadId)
              }
              setStagedUploadId(null)
              setStagedUploadExpiresAt(null)
              setSelectedFile(null)
              setUploadError(null)
              resetAnalysisState()
            }}
            onRetryPreservedUpload={
              uploadError?.repositoryPreserved && uploadError?.retryToken
                ? () =>
                    executeProjectCreation({
                      retryOptions: {
                        projectId: uploadError.projectId,
                        retryToken: uploadError.retryToken,
                      },
                    })
                : undefined
            }
            onCheckExistingProjects={handleCheckExistingProjects}
          />
        )
      ) : currentStep === 1 ? (
        analysisStatus === 'analyzing' ? (
          <AnalysisProgress
            file={selectedFile}
            uploadPercent={uploadPercent}
            isAccepted={Boolean(stagedUploadId)}
            processingStatus={polledStatus}
            processingStage={statusQuery.data?.processingStage || null}
            processingProgress={statusQuery.data?.progress ?? 0}
            queueState={statusQuery.data?.queueState || null}
            onCancel={handleCancelAnalysis}
            onGoToDashboard={() => navigate('/dashboard')}
          />
        ) : analysisStatus === 'success' && analysisResult ? (
          <AnalysisResult
            projectName={projectName}
            result={analysisResult}
            onBackToUpload={handleBackToUpload}
            onContinue={handleContinueToConfiguration}
          />
        ) : (
          <section
            role="alert"
            className="rounded-xl border border-destructive/25 bg-card p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8"
          >
            <div className="mx-auto flex max-w-lg flex-col items-center text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-red-100 text-destructive">
                <AlertCircle className="size-6" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-foreground">
                Project analysis failed
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {analysisError?.message ||
                  'Unable to analyze your project archive. Please review the file and try again.'}
              </p>

              {Array.isArray(analysisError?.suggestions) &&
              analysisError.suggestions.length > 0 ? (
                <ul className="mt-4 w-full space-y-1.5 rounded-lg border border-border bg-background/70 p-3.5 text-left text-xs text-muted-foreground">
                  {analysisError.suggestions.map((tip, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                      />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <div className="mt-6 flex w-full flex-col-reverse gap-2.5 sm:w-auto sm:flex-row">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={handleBackToUpload}
                  className="h-10 gap-1.5 px-5"
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                  <span>Back to Upload</span>
                </Button>

                {canRetryAnalysis ? (
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => runAnalysis(selectedFile)}
                    className="h-10 gap-1.5 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    <span>Retry Analysis</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </section>
        )
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleFormSubmit}
            noValidate
            className="min-w-0 space-y-5 lg:col-span-7 xl:col-span-8"
          >
            <input
              ref={replaceInputRef}
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              onChange={handleReplaceInputChange}
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />

            <section
              aria-labelledby="zip-selection-heading"
              className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
            >
              <div className="mb-4">
                <h3
                  id="zip-selection-heading"
                  className="text-base font-semibold text-foreground"
                >
                  Project ZIP file
                </h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Select a single ZIP file containing your project source code.
                </p>
              </div>

              {selectedFile ? (
                <div className="space-y-2.5">
                  <SelectedFileCard
                    file={selectedFile}
                    onReplace={handleReplaceClick}
                    onRemove={handleRemoveFile}
                  />
                  {fileError ? (
                    <p
                      role="alert"
                      className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                    >
                      <AlertCircle
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{fileError}</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <ZipUploadZone
                  onFileSelect={handleFileSelect}
                  onFileError={setFileError}
                  error={fileError}
                />
              )}
            </section>

            <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={handleCancelClick}
                className="h-10 w-full sm:w-auto sm:px-5"
              >
                Cancel
              </Button>

              <Button
                type="submit"
                size="lg"
                disabled={analysisStatus === 'analyzing'}
                className="h-10 w-full gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary-hover sm:w-auto"
              >
                <SearchCode className="size-4" aria-hidden="true" />
                <span>Analyse Project</span>
              </Button>
            </div>
          </form>

          <div className="min-w-0 lg:col-span-5 xl:col-span-4">
            <UploadGuidelines />
          </div>
        </div>
      )}

      {/* Single reusable unsaved-changes confirmation dialog */}
      <Dialog
        open={isBlocked}
        onOpenChange={(open) => {
          if (!open) stayHere()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Leave project setup?</DialogTitle>
            <DialogDescription>
              {createStatus === 'creating'
                ? 'Your project is currently being created. Leaving this page may interrupt progress monitoring here, while the server operation may still continue.'
                : 'Your selected file and unsaved changes will be lost if you leave this page.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={stayHere}>
              Stay here
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmLeave}
            >
              Leave page
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </motion.div>
  )
}

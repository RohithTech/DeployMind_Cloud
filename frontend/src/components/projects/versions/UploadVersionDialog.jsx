import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  UploadCloud,
} from 'lucide-react'
import { SelectedFileCard } from '@/components/projects/new/SelectedFileCard'
import { ZipUploadZone } from '@/components/projects/new/ZipUploadZone'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { VersionUploadProgress } from '@/components/projects/versions/VersionUploadProgress'
import { VersionUploadSuccess } from '@/components/projects/versions/VersionUploadSuccess'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/hooks/useAuth'
import { useNotificationStore } from '@/store/notificationStore'
import {
  reconcileProjectVersion,
  uploadProjectVersion,
} from '@/services/project.service'
import { getSafeHttpUrl } from '@/utils/projectFormat'

const MAX_MESSAGE_LENGTH = 240

export const UploadVersionDialog = ({
  project,
  open,
  onOpenChange,
  canDeploy = true,
  hasExistingHosting = false,
  onPublishUpdate,
  onVersionSaved,
  onViewHistory,
  onRefreshProject,
}) => {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id ?? null
  const replaceInputRef = useRef(null)
  const submitLockRef = useRef(false)

  // Strictly in-memory; never persisted to browser storage or URL params
  const [selectedFile, setSelectedFile] = useState(null)
  const [fileError, setFileError] = useState(null)
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('idle') // 'idle' | 'uploading' | 'success' | 'no_changes' | 'error'
  const [uploadPercent, setUploadPercent] = useState(null)
  const [loadedBytes, setLoadedBytes] = useState(0)
  const [totalBytes, setTotalBytes] = useState(0)
  const [result, setResult] = useState(null)
  const [errorState, setErrorState] = useState(null)
  const [isReconciling, setIsReconciling] = useState(false)

  const projectId = project?.id ? String(project.id) : null
  const currentVersionNumber = Number.isInteger(project?.latestVersionNumber)
    ? project.latestVersionNumber
    : 0
  const githubUrl = getSafeHttpUrl(project?.github?.repositoryUrl)

  const resetDialogState = useCallback(() => {
    setSelectedFile(null)
    setFileError(null)
    setMessage('')
    setStatus('idle')
    setUploadPercent(null)
    setLoadedBytes(0)
    setTotalBytes(0)
    setResult(null)
    setErrorState(null)
    setIsReconciling(false)
    submitLockRef.current = false
  }, [])

  // Clear local state and release ZIP reference when dialog closes
  useEffect(() => {
    if (!open) {
      resetDialogState()
    }
  }, [open, resetDialogState])

  const invalidateVersionCaches = useCallback(
    async (savedVersionNumber = null) => {
      if (!userId || !projectId) return
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects', userId] }),
        queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', projectId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['project-versions', userId, projectId],
        }),
        ...(Number.isInteger(savedVersionNumber) && savedVersionNumber > 0
          ? [
              queryClient.invalidateQueries({
                queryKey: [
                  'project-version',
                  userId,
                  projectId,
                  savedVersionNumber,
                ],
              }),
            ]
          : []),
      ])
    },
    [queryClient, userId, projectId]
  )

  const handleOpenChange = (nextOpen) => {
    if (!nextOpen && (status === 'uploading' || isReconciling)) {
      return
    }
    onOpenChange?.(nextOpen)
  }

  const handleUpload = async () => {
    if (!projectId || !selectedFile || submitLockRef.current) return

    submitLockRef.current = true
    setStatus('uploading')
    setErrorState(null)
    setResult(null)
    setUploadPercent(0)
    setLoadedBytes(0)
    setTotalBytes(selectedFile.size || 0)

    try {
      const outcome = await uploadProjectVersion(
        projectId,
        {
          file: selectedFile,
          message,
          expectedVersionNumber: currentVersionNumber,
        },
        {
          onUploadProgress: (progressEvent) => {
            const loaded = progressEvent?.loaded ?? 0
            const total = progressEvent?.total ?? selectedFile.size ?? 0
            setLoadedBytes(loaded)
            setTotalBytes(total)
            if (total > 0) {
              setUploadPercent(Math.min(100, (loaded / total) * 100))
            }
          },
        }
      )

      // Release original ZIP reference immediately after server confirmation
      setSelectedFile(null)

      if (outcome.noChanges) {
        setResult(outcome)
        setStatus('no_changes')
        toast.info('No changes detected', {
          description: 'Your project is already up to date.',
        })
        await invalidateVersionCaches()
        return
      }

      setResult(outcome)
      setStatus('success')
      toast.success(
        outcome.versionNumber
          ? `Version v${outcome.versionNumber} saved`
          : 'New version saved'
      )
      if (userId && projectId && outcome.versionNumber) {
        useNotificationStore.getState().addNotification({
          userId,
          type: 'version_saved',
          severity: 'success',
          title: `Version ${outcome.versionNumber} saved`,
          message: 'Your updated project files have been saved.',
          projectId,
          versionNumber: outcome.versionNumber,
          target: `/projects/${encodeURIComponent(projectId)}`,
          dedupeKey: `version:${projectId}:${outcome.versionNumber}:saved`,
        })
      }
      await invalidateVersionCaches(outcome.versionNumber)
      onVersionSaved?.(outcome)
    } catch (err) {
      if (err?.canceled) {
        setStatus('idle')
        return
      }
      if (err?.code === 'VERSION_PERSISTENCE_FAILED' && userId && projectId) {
        useNotificationStore.getState().addNotification({
          userId,
          type: 'version_recovery_required',
          severity: 'warning',
          title: 'Update needs attention',
          message: `Complete the pending version save for ${project?.name || 'your project'}.`,
          projectId,
          target: `/projects/${encodeURIComponent(projectId)}`,
          dedupeKey: `version:${projectId}:recovery:${err.commitSha || 'pending'}`,
        })
      }
      setErrorState(err)
      setStatus('error')
    } finally {
      submitLockRef.current = false
    }
  }

  const handleReconcile = async () => {
    if (!projectId || isReconciling) return
    setIsReconciling(true)

    try {
      const reconcileResult = await reconcileProjectVersion(projectId)
      await invalidateVersionCaches(reconcileResult.versionNumber)
      if (reconcileResult.reconciled) {
        setSelectedFile(null)
        setResult({
          versionNumber: reconcileResult.versionNumber,
          version: reconcileResult.version,
          commitSha: reconcileResult.version?.commitSha || null,
          previousCommitSha:
            reconcileResult.version?.previousCommitSha || null,
          uploadedFilesCount:
            reconcileResult.version?.uploadedFilesCount ?? null,
        })
        setErrorState(null)
        setStatus('success')
        toast.success(
          reconcileResult.versionNumber
            ? `Version v${reconcileResult.versionNumber} save completed`
            : 'Version save completed'
        )
        onVersionSaved?.(reconcileResult)
      } else {
        toast.info(
          reconcileResult.message || 'No pending version save was found.'
        )
      }
    } catch (err) {
      setErrorState(err)
      toast.error('Could not complete version save', {
        description: err?.message || 'Please try again.',
      })
    } finally {
      setIsReconciling(false)
    }
  }

  const handleRefreshProject = async () => {
    await invalidateVersionCaches()
    await onRefreshProject?.()
    setErrorState(null)
    setStatus('idle')
  }

  const isBusy = status === 'uploading' || isReconciling
  const canSubmit = Boolean(selectedFile) && !isBusy && !fileError
  const errorCode = errorState?.code || null
  const isPersistenceFailed = errorCode === 'VERSION_PERSISTENCE_FAILED'
  const isExternalChanges = errorCode === 'EXTERNAL_REPOSITORY_CHANGES'
  const isVersionConflict = errorCode === 'VERSION_CONFLICT'
  const isInProgress = errorCode === 'SOURCE_UPDATE_IN_PROGRESS'
  const isAutoDeployEnabled = Boolean(
    project?.deploymentSettings?.autoDeploy?.enabled
  )
  const requiresPendingRecovery =
    isPersistenceFailed ||
    errorCode === 'VERSION_PERSISTENCE_PENDING' ||
    Boolean(project?.sourceUpdate?.requiresRecovery)

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={!isBusy}
        className="max-h-[90vh] overflow-y-auto sm:max-w-[540px]"
      >
        <DialogHeader>
          <DialogTitle>Upload New Version</DialogTitle>
          <DialogDescription>
            Upload an updated ZIP archive to save a new source version for this
            project.
          </DialogDescription>
        </DialogHeader>

        {/* Compact project identity bar */}
        {project ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <TechnologyIcon
                framework={project.detectedFramework}
                variant="avatar"
                className="size-9 rounded-lg"
                iconClassName="size-4"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">
                  {project.name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {project.detectedFramework || 'Web project'}
                </p>
              </div>
            </div>

            {currentVersionNumber > 0 ? (
              <Badge
                variant="outline"
                className="shrink-0 rounded-full border-violet-200 bg-white px-2.5 font-mono text-[11px] font-semibold text-primary"
              >
                v{currentVersionNumber}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="shrink-0 rounded-full border-border bg-white px-2.5 text-[11px] font-medium text-muted-foreground"
              >
                No version yet
              </Badge>
            )}
          </div>
        ) : null}

        {status === 'uploading' ? (
          <VersionUploadProgress
            fileName={selectedFile?.name}
            loadedBytes={loadedBytes}
            totalBytes={totalBytes}
            uploadPercent={uploadPercent}
          />
        ) : status === 'success' ? (
          <VersionUploadSuccess
            projectId={projectId}
            result={result}
            canDeploy={canDeploy}
            hasExistingHosting={hasExistingHosting}
            onPublishUpdate={onPublishUpdate}
            onViewHistory={onViewHistory}
            onClose={() => onOpenChange?.(false)}
          />
        ) : status === 'no_changes' ? (
          <div className="space-y-4">
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-blue-950"
            >
              <Info className="mt-0.5 size-5 shrink-0 text-blue-600" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">No changes detected</p>
                <p className="text-xs leading-relaxed text-blue-900/85">
                  {result?.message ||
                    'The uploaded ZIP matches your current project source. No new version was created.'}
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange?.(false)}
                className="min-h-10 bg-white sm:min-h-9"
              >
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : requiresPendingRecovery ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100"
            >
              <AlertTriangle
                className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-amber-950 dark:text-amber-100">
                  Finish saving your update
                </p>
                <p className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
                  {errorState?.message ||
                    'Your project update needs to be verified before you can continue.'}
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isReconciling}
                onClick={handleRefreshProject}
                className="min-h-10 gap-1.5 bg-white sm:min-h-9"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>Check Status</span>
              </Button>
              <Button
                type="button"
                disabled={isReconciling}
                onClick={handleReconcile}
                className="min-h-10 gap-1.5 sm:min-h-9"
              >
                {isReconciling ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="size-4" aria-hidden="true" />
                )}
                <span>Complete Version Save</span>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Error banners mapped to exact backend codes */}
            {status === 'error' && errorState ? (
              <div
                role="alert"
                className="space-y-2.5 rounded-xl border border-destructive/30 bg-red-50/70 p-3.5 text-sm text-red-950"
              >
                <div className="flex items-start gap-2.5">
                  {isPersistenceFailed || isInProgress || isVersionConflict ? (
                    <AlertTriangle
                      className="mt-0.5 size-4 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="mt-0.5 size-4 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-relaxed font-medium text-red-950">
                      {errorState.message}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pl-6">
                  {isPersistenceFailed ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={isReconciling}
                      onClick={handleReconcile}
                      className="h-8 gap-1.5"
                    >
                      {isReconciling ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                      )}
                      <span>Complete Version Save</span>
                    </Button>
                  ) : null}

                  {isVersionConflict || isInProgress || errorState.uncertainOutcome ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleRefreshProject}
                      className="h-8 gap-1.5 bg-white"
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>
                        {isInProgress ? 'Check Status Again' : 'Refresh Project'}
                      </span>
                    </Button>
                  ) : null}

                  {isExternalChanges && githubUrl ? (
                    <Button
                      asChild
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 bg-white"
                    >
                      <a
                        href={githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        <span>View on GitHub</span>
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* ZIP dropzone or selected file card */}
            {selectedFile ? (
              <>
                <input
                  ref={replaceInputRef}
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                  onChange={(event) => {
                    const nextFile = event.target.files?.[0]
                    event.target.value = ''
                    if (!nextFile) return
                    setFileError(null)
                    setErrorState(null)
                    setStatus('idle')
                    setSelectedFile(nextFile)
                  }}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="sr-only"
                />
                <SelectedFileCard
                  file={selectedFile}
                  disabled={isBusy}
                  onReplace={() => replaceInputRef.current?.click()}
                  onRemove={() => {
                    setSelectedFile(null)
                    setFileError(null)
                  }}
                />
              </>
            ) : (
              <ZipUploadZone
                onFileSelect={(file) => {
                  setSelectedFile(file)
                  setFileError(null)
                  setErrorState(null)
                  if (status === 'error') setStatus('idle')
                }}
                onFileError={setFileError}
                error={fileError}
                disabled={isBusy}
              />
            )}

            {/* Optional change note */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="version-message-input"
                  className="text-sm font-medium text-foreground"
                >
                  What changed?{' '}
                  <span className="font-normal text-muted-foreground">
                    (Optional)
                  </span>
                </label>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {message.length}/{MAX_MESSAGE_LENGTH}
                </span>
              </div>
              <Textarea
                id="version-message-input"
                value={message}
                maxLength={MAX_MESSAGE_LENGTH}
                disabled={isBusy}
                rows={2}
                placeholder="Updated homepage and added contact form"
                onChange={(event) =>
                  setMessage(event.target.value.slice(0, MAX_MESSAGE_LENGTH))
                }
                className="resize-none bg-white"
              />
            </div>

            {/* Concise replacement & publishing notice */}
            <div className="space-y-1 rounded-lg border border-border bg-background/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
              <p className="text-foreground/90">
                Your current project files will be replaced. Files missing from
                this ZIP will be removed from the new snapshot, while previous
                versions remain in your history.
              </p>
              <p>
                {isAutoDeployEnabled
                  ? 'Your website will be published automatically after this version is saved.'
                  : 'Publishing is normally a separate step for DeployMind-managed hosting. Enable Automatic Deployment on Project Details to publish future updates automatically.'}
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => handleOpenChange(false)}
                className="min-h-10 bg-white sm:min-h-9"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!canSubmit}
                onClick={handleUpload}
                className="min-h-10 gap-1.5 sm:min-h-9"
              >
                <UploadCloud className="size-4" aria-hidden="true" />
                <span>
                  {isAutoDeployEnabled ? 'Upload & Publish' : 'Upload Version'}
                </span>
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

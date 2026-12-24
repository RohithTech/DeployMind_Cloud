import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  AlertCircle,
  CheckCircle2,
  History,
  Info,
  Loader2,
  Rocket,
  RotateCcw,
} from 'lucide-react'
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
import { useAuth } from '@/hooks/useAuth'
import { restoreProjectVersion } from '@/services/project.service'
import { useNotificationStore } from '@/store/notificationStore'

export const RestoreVersionDialog = ({
  project,
  targetVersionNumber,
  open,
  onOpenChange,
  hasExistingHosting = false,
  canDeploy = true,
  onPublishUpdate,
  onRestored,
  onViewHistory,
}) => {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id ?? null
  const lockRef = useRef(false)

  const [status, setStatus] = useState('idle') // 'idle' | 'restoring' | 'success' | 'no_changes' | 'error'
  const [result, setResult] = useState(null)
  const [errorState, setErrorState] = useState(null)

  const projectId = project?.id ? String(project.id) : null
  const currentVersionNumber = Number.isInteger(project?.latestVersionNumber)
    ? project.latestVersionNumber
    : 0
  const expectedNextVersion = currentVersionNumber + 1

  const reset = useCallback(() => {
    setStatus('idle')
    setResult(null)
    setErrorState(null)
    lockRef.current = false
  }, [])

  useEffect(() => {
    if (!open) {
      reset()
    }
  }, [open, reset])

  const invalidateCaches = useCallback(
    async (newVersionNumber = null) => {
      if (!userId || !projectId) return
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects', userId] }),
        queryClient.invalidateQueries({
          queryKey: ['projects', userId, 'detail', projectId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['project-versions', userId, projectId],
        }),
        ...(Number.isInteger(newVersionNumber) && newVersionNumber > 0
          ? [
              queryClient.invalidateQueries({
                queryKey: [
                  'project-version',
                  userId,
                  projectId,
                  newVersionNumber,
                ],
              }),
            ]
          : []),
      ])
    },
    [queryClient, userId, projectId]
  )

  const handleRestore = async () => {
    if (!projectId || !targetVersionNumber || lockRef.current) return
    lockRef.current = true
    setStatus('restoring')
    setErrorState(null)

    try {
      const outcome = await restoreProjectVersion(
        projectId,
        targetVersionNumber,
        { expectedVersionNumber: currentVersionNumber }
      )

      if (outcome.noChanges) {
        setResult(outcome)
        setStatus('no_changes')
        toast.info('No changes needed', {
          description: outcome.message,
        })
        await invalidateCaches()
        return
      }

      setResult(outcome)
      setStatus('success')
      toast.success(
        `Version ${targetVersionNumber} restored as v${outcome.versionNumber}`
      )

      if (userId && outcome.versionNumber) {
        useNotificationStore.getState().addNotification({
          userId,
          type: 'version_restored',
          severity: 'success',
          title: 'Version restored',
          message: `Version ${targetVersionNumber} was restored as version ${outcome.versionNumber}.`,
          projectId,
          versionNumber: outcome.versionNumber,
          target: `/projects/${encodeURIComponent(projectId)}`,
          dedupeKey: `version:${projectId}:${outcome.versionNumber}:restored`,
        })
      }

      await invalidateCaches(outcome.versionNumber)
      onRestored?.(outcome)
    } catch (err) {
      if (err?.canceled) {
        setStatus('idle')
        return
      }
      setErrorState(err)
      setStatus('error')

      if (userId) {
        const isRecovery = err?.code === 'VERSION_PERSISTENCE_FAILED'
        useNotificationStore.getState().addNotification({
          userId,
          type: isRecovery ? 'version_recovery_required' : 'version_restore_failed',
          severity: isRecovery ? 'warning' : 'error',
          title: isRecovery
            ? 'Version restoration needs attention'
            : `Unable to restore version ${targetVersionNumber}.`,
          message: err?.message || 'Please check your project and try again.',
          projectId,
          target: `/projects/${encodeURIComponent(projectId)}`,
          dedupeKey: isRecovery
            ? `version:${projectId}:recovery:${err.commitSha || 'pending'}`
            : `version:${projectId}:${targetVersionNumber}:restore_failed:${Date.now()}`,
        })
      }
    } finally {
      lockRef.current = false
    }
  }

  const isBusy = status === 'restoring'

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBusy) return
        onOpenChange?.(nextOpen)
      }}
    >
      <DialogContent showCloseButton={!isBusy} className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>
            {status === 'success'
              ? `Version ${targetVersionNumber} restored successfully!`
              : `Restore version ${targetVersionNumber}?`}
          </DialogTitle>
          <DialogDescription>
            {status === 'success'
              ? `Your restored source has been saved as version ${result?.versionNumber}.`
              : `Your project files will be replaced with the source code from version ${targetVersionNumber}.`}
          </DialogDescription>
        </DialogHeader>

        {status === 'restoring' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 rounded-xl border border-violet-200/80 bg-accent/40 p-4"
          >
            <Loader2
              className="size-5 shrink-0 animate-spin text-primary"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                Restoring version {targetVersionNumber}...
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Preparing your previous project files.
              </p>
            </div>
          </div>
        ) : status === 'success' ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <CheckCircle2
                className="mt-0.5 size-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <p className="text-xs leading-relaxed text-emerald-950">
                All previous versions remain available in your version history.
                Publish this update whenever you are ready.
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onViewHistory?.()
                  onOpenChange?.(false)
                }}
                className="min-h-10 gap-1.5 bg-white sm:min-h-9"
              >
                <History className="size-4" aria-hidden="true" />
                <span>View Version History</span>
              </Button>

              {canDeploy && projectId ? (
                hasExistingHosting && typeof onPublishUpdate === 'function' ? (
                  <Button
                    type="button"
                    onClick={() => {
                      onOpenChange?.(false)
                      onPublishUpdate()
                    }}
                    className="min-h-10 gap-1.5 sm:min-h-9"
                  >
                    <Rocket className="size-4" aria-hidden="true" />
                    <span>Publish Update</span>
                  </Button>
                ) : (
                  <Button asChild className="min-h-10 gap-1.5 sm:min-h-9">
                    <Link
                      to={`/projects/${encodeURIComponent(projectId)}/deploy`}
                      onClick={() => onOpenChange?.(false)}
                    >
                      <Rocket className="size-4" aria-hidden="true" />
                      <span>Continue to Publishing</span>
                    </Link>
                  </Button>
                )
              ) : null}
            </DialogFooter>
          </div>
        ) : status === 'no_changes' ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-950">
              <Info className="mt-0.5 size-4 shrink-0 text-blue-600" aria-hidden="true" />
              <p>{result?.message}</p>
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
        ) : (
          <div className="space-y-4">
            {status === 'error' && errorState ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-red-50/70 p-3.5 text-xs text-red-950"
              >
                <AlertCircle
                  className="mt-0.5 size-4 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <p className="leading-relaxed">{errorState.message}</p>
              </div>
            ) : null}

            <dl className="space-y-2 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Current version</dt>
                <dd>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    v{currentVersionNumber}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Restore from</dt>
                <dd>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    v{targetVersionNumber}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Expected new version</dt>
                <dd>
                  <Badge
                    variant="outline"
                    className="border-violet-200 bg-accent/60 font-mono text-[11px] font-semibold text-primary"
                  >
                    v{expectedNextVersion}
                  </Badge>
                </dd>
              </div>
            </dl>

            <p className="text-xs leading-relaxed text-muted-foreground">
              Your previous versions will remain available in version history.
              Publishing is normally a separate action for DeployMind-managed
              hosting; if external auto-deployment is enabled on your provider,
              changes may publish automatically.
            </p>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange?.(false)}
                className="min-h-10 bg-white sm:min-h-9"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleRestore}
                className="min-h-10 gap-1.5 sm:min-h-9"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                <span>Restore Version</span>
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

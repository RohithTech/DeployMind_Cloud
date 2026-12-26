import { useId, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useProject } from '@/hooks/useProject'
import { deleteProject } from '@/services/project.service'

const RESOURCE_LABELS = {
  render: 'Render',
  cloudflare: 'Cloudflare Pages',
  github: 'GitHub',
}

const isIncompleteStatus = (status) =>
  status === 'failed' || status === 'uncertain' || status === 'pending'

const formatLinkedNames = (names) => {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

const DeleteProjectDialogContent = ({
  project,
  onClose,
  onDeleted,
  onPartialCleanup,
  onUncertainOutcome,
}) => {
  const confirmInputId = useId()
  const submissionLockRef = useRef(false)

  const [mode, setMode] = useState('workspace') // 'workspace' | 'everywhere'
  const [confirmName, setConfirmName] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [isUncertain, setIsUncertain] = useState(false)
  const [cleanupResult, setCleanupResult] = useState(null)

  const detailQuery = useProject(project.id, {
    enabled: Boolean(project?.id),
    staleTime: 0,
  })

  const authoritativeProject =
    detailQuery.isSuccess && detailQuery.data ? detailQuery.data : null
  const isLoadingDetails = detailQuery.isLoading
  const detailError =
    detailQuery.isError && !detailQuery.error?.canceled
      ? detailQuery.error?.message || 'Unable to load project details.'
      : ''

  const expectedName = authoritativeProject?.name || project?.name || ''
  const hasRender = Boolean(authoritativeProject?.providers?.render?.serviceId)
  const hasCloudflare = Boolean(
    authoritativeProject?.providers?.cloudflare?.projectName
  )
  const hasGithub = Boolean(
    authoritativeProject?.github?.repositoryId &&
      authoritativeProject?.github?.owner &&
      authoritativeProject?.github?.name
  )

  const linkedProviderNames = [
    hasGithub ? RESOURCE_LABELS.github : null,
    hasRender ? RESOURCE_LABELS.render : null,
    hasCloudflare ? RESOURCE_LABELS.cloudflare : null,
  ].filter(Boolean)
  const hasExternalResources = linkedProviderNames.length > 0

  const isDeleteEverywhere = mode === 'everywhere' && hasExternalResources
  const isNameMatch = Boolean(expectedName) && confirmName === expectedName

  const canSubmit = Boolean(
    authoritativeProject &&
      !isLoadingDetails &&
      !detailError &&
      !isDeleting &&
      (!isDeleteEverywhere || isNameMatch)
  )

  const executeDelete = async (payload) => {
    if (submissionLockRef.current || isDeleting) return
    submissionLockRef.current = true
    setIsDeleting(true)
    setErrorMessage('')
    setIsUncertain(false)

    try {
      const result = await deleteProject(project.id, payload)
      setCleanupResult(result)

      if (result.projectDeleted) {
        toast.dismiss()
        toast.success('Project removed', {
          description: `"${expectedName}" was removed from DeployMind.`,
        })
        await onDeleted?.(result)
      } else {
        toast.dismiss()
        toast.warning("Some resources couldn't be removed.", {
          description: result.message,
        })
        await onPartialCleanup?.(result)
      }
    } catch (error) {
      if (error?.canceled) return

      setErrorMessage(
        error?.message || 'Unable to remove this project right now.'
      )

      if (error?.uncertainOutcome) {
        setIsUncertain(true)
        await onUncertainOutcome?.(project.id)
      }

      toast.dismiss()
      toast.error('Could not remove project', {
        description:
          error?.message || 'Check your connection and try again.',
      })
    } finally {
      submissionLockRef.current = false
      setIsDeleting(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!canSubmit) return

    if (isDeleteEverywhere) {
      await executeDelete({
        deleteRender: hasRender,
        deleteCloudflare: hasCloudflare,
        deleteGithub: hasGithub,
        confirmationName: confirmName,
      })
    } else {
      await executeDelete({
        deleteRender: false,
        deleteCloudflare: false,
        deleteGithub: false,
      })
    }
  }

  const handleRetryCleanup = async () => {
    if (!cleanupResult?.cleanup) return
    const c = cleanupResult.cleanup
    await executeDelete({
      deleteRender: Boolean(hasRender && isIncompleteStatus(c.render)),
      deleteCloudflare: Boolean(
        hasCloudflare && isIncompleteStatus(c.cloudflare)
      ),
      deleteGithub: Boolean(hasGithub && isIncompleteStatus(c.github)),
      confirmationName: expectedName,
    })
  }

  // Compact result view for complete success or partial failure
  if (cleanupResult) {
    const c = cleanupResult.cleanup || {}
    const errs = cleanupResult.errors || {}
    const unresolved = ['render', 'cloudflare', 'github'].filter((key) =>
      isIncompleteStatus(c[key])
    )

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <DialogHeader className="pr-8">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                cleanupResult.projectDeleted
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {cleanupResult.projectDeleted ? (
                <CheckCircle2 className="size-5" />
              ) : (
                <AlertTriangle className="size-5" />
              )}
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-base font-semibold text-foreground">
                {cleanupResult.projectDeleted
                  ? 'Project removed'
                  : "Some resources couldn't be removed."}
              </DialogTitle>
              <DialogDescription className="mt-1 text-sm text-muted-foreground">
                {cleanupResult.projectDeleted
                  ? `"${expectedName}" has been removed from DeployMind.`
                  : 'Completed deletions were recorded and will not be repeated.'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {!cleanupResult.projectDeleted && unresolved.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-secondary/30 px-3 text-xs">
            {unresolved.map((key) => (
              <li key={key} className="space-y-0.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {RESOURCE_LABELS[key]}
                  </span>
                  <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
                    {c[key] === 'uncertain' ? 'Uncertain' : 'Failed'}
                  </span>
                </div>
                {errs[key] ? (
                  <p className="break-words text-[11px] text-destructive">
                    {errs[key]}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">{errorMessage}</p>
          </div>
        ) : null}

        <DialogFooter className="mt-1 sm:justify-end">
          {cleanupResult.projectDeleted ? (
            <Button
              type="button"
              onClick={onClose}
              className="min-h-10 sm:min-h-9 sm:min-w-24"
            >
              Done
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isDeleting}
                onClick={onClose}
                className="min-h-10 bg-white sm:min-h-9 sm:min-w-24"
              >
                Close
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={isDeleting}
                onClick={handleRetryCleanup}
                className="min-h-10 gap-2 sm:min-h-9"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Retrying…</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="size-4" aria-hidden="true" />
                    <span>Retry Cleanup</span>
                  </>
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </div>
    )
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex min-w-0 flex-col gap-4"
    >
      <DialogHeader className="pr-8">
        <DialogTitle className="text-lg font-semibold text-foreground">
          Delete project?
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          How would you like to remove{' '}
          <span className="break-all font-medium text-foreground">
            &ldquo;{expectedName}&rdquo;
          </span>
          ?
        </DialogDescription>
      </DialogHeader>

      {isLoadingDetails ? (
        <div role="status" aria-live="polite" className="space-y-2 py-1">
          <span className="sr-only">Loading project details</span>
          <div className="h-14 animate-pulse rounded-lg bg-secondary" />
          <div className="h-14 animate-pulse rounded-lg bg-secondary" />
        </div>
      ) : detailError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive"
        >
          <p className="break-words">{detailError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => detailQuery.refetch()}
            className="min-h-9 gap-1.5 bg-white text-foreground"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </div>
      ) : hasExternalResources ? (
        <div className="space-y-2.5">
          {/* Option 1: Workspace only (default, neutral) */}
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
              mode === 'workspace'
                ? 'border-foreground/30 bg-secondary/50'
                : 'border-border bg-white hover:bg-secondary/30'
            }`}
          >
            <input
              type="radio"
              name="delete-option"
              checked={mode === 'workspace'}
              disabled={isDeleting}
              onChange={() => {
                setMode('workspace')
                setConfirmName('')
                setErrorMessage('')
              }}
              className="mt-1 accent-primary"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">
                Remove from DeployMind only
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Remove this project and its version history. Your GitHub
                repository and hosted websites will remain available.
              </span>
              {Number.isInteger(project?.latestVersionNumber) &&
              project.latestVersionNumber > 0 ? (
                <span className="mt-1 block text-[11px] font-medium text-foreground/80">
                  {project.latestVersionNumber} saved version
                  {project.latestVersionNumber === 1 ? '' : 's'} will also be
                  removed.
                </span>
              ) : null}
            </span>
          </label>

          {/* Option 2: Delete everywhere (subtle destructive) */}
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
              mode === 'everywhere'
                ? 'border-destructive/40 bg-red-50/50'
                : 'border-border bg-white hover:bg-red-50/20'
            }`}
          >
            <input
              type="radio"
              name="delete-option"
              checked={mode === 'everywhere'}
              disabled={isDeleting}
              onChange={() => {
                setMode('everywhere')
                setErrorMessage('')
              }}
              className="mt-1 accent-destructive"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-destructive">
                Delete everywhere
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Permanently delete this project, its version history, linked
                GitHub repository and hosted websites.
              </span>
            </span>
          </label>

          {isDeleteEverywhere ? (
            <div className="space-y-2.5 rounded-lg border border-destructive/25 bg-red-50/40 p-3">
              <p className="text-xs leading-relaxed text-destructive">
                This will permanently remove{' '}
                <strong>{formatLinkedNames(linkedProviderNames)}</strong>.
                {hasGithub ? ' Source code will be permanently deleted.' : ''}
                {hasRender || hasCloudflare
                  ? ' Published websites will stop working.'
                  : ''}
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor={confirmInputId}
                  className="block text-xs font-medium text-foreground"
                >
                  Type <strong className="break-all">{expectedName}</strong> to
                  confirm
                </label>
                <Input
                  id={confirmInputId}
                  type="text"
                  autoComplete="off"
                  autoFocus
                  disabled={isDeleting}
                  value={confirmName}
                  onChange={(e) => {
                    setConfirmName(e.target.value)
                    if (errorMessage) setErrorMessage('')
                  }}
                  placeholder={expectedName}
                  className="h-10 bg-white text-base md:h-9 md:text-sm"
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="rounded-lg border border-border bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          This will remove the project from your DeployMind workspace. This
          cannot be undone within DeployMind.
        </p>
      )}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="break-words">{errorMessage}</p>
            {isUncertain ? (
              <p className="text-muted-foreground">
                Your projects list was refreshed to verify current status.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <DialogFooter className="mt-1 sm:justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={isDeleting}
          onClick={onClose}
          className="min-h-10 bg-white sm:min-h-9 sm:min-w-24"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={!canSubmit}
          className="min-h-10 gap-2 sm:min-h-9 sm:min-w-36"
        >
          {isDeleting ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>
                {isDeleteEverywhere ? 'Deleting…' : 'Removing…'}
              </span>
            </>
          ) : (
            <span>
              {isDeleteEverywhere ? 'Delete Everywhere' : 'Remove Project'}
            </span>
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}

export const DeleteProjectDialog = ({
  project,
  open,
  onOpenChange,
  onDeleted,
  onPartialCleanup,
  onUncertainOutcome,
}) => (
  <Dialog
    open={open}
    onOpenChange={(nextOpen) => {
      if (!nextOpen) onOpenChange(false)
    }}
  >
    <DialogContent className="rounded-xl border border-border bg-card p-4 shadow-md sm:max-w-[440px] sm:p-5 [&_[data-slot=dialog-footer]]:-mx-4 [&_[data-slot=dialog-footer]]:-mb-4 sm:[&_[data-slot=dialog-footer]]:-mx-5 sm:[&_[data-slot=dialog-footer]]:-mb-5">
      {open && project?.id ? (
        <DeleteProjectDialogContent
          key={project.id}
          project={project}
          onClose={() => onOpenChange(false)}
          onDeleted={onDeleted}
          onPartialCleanup={onPartialCleanup}
          onUncertainOutcome={onUncertainOutcome}
        />
      ) : null}
    </DialogContent>
  </Dialog>
)

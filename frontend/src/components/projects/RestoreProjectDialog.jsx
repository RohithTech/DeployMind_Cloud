import { useRef, useState } from 'react'
import { AlertCircle, ArchiveRestore, Loader2 } from 'lucide-react'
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
import { cn } from '@/lib/utils'
import { restoreProject } from '@/services/project.service'
import { getFrameworkVisual } from '@/utils/projectFormat'

const RestoreProjectDialogContent = ({ project, onClose, onRestored }) => {
  const submissionLockRef = useRef(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const visual = getFrameworkVisual(project?.framework || project?.detectedFramework)
  const FrameworkIcon = visual.icon

  const handleConfirm = async () => {
    if (submissionLockRef.current || isRestoring || !project?.id) return
    submissionLockRef.current = true
    setIsRestoring(true)
    setErrorMessage('')

    try {
      const updated = await restoreProject(project.id)
      toast.dismiss()
      toast.success('Project restored', {
        description: `"${updated.name}" is back in your projects list.`,
      })
      await onRestored?.(updated)
      onClose()
    } catch (error) {
      if (error?.canceled) return
      setErrorMessage(
        error?.message || 'Unable to restore this project right now. Please try again.'
      )
      toast.dismiss()
      toast.error('Could not restore project', {
        description:
          error?.message || 'Check your connection and try again.',
      })
    } finally {
      submissionLockRef.current = false
      setIsRestoring(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader className="pr-8">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary"
          >
            <ArchiveRestore className="size-5" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold leading-snug text-foreground">
              Restore this project?
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm leading-relaxed text-muted-foreground">
              This project will return to your projects list. You will be able
              to edit and publish it again.
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-secondary/40 p-3">
        <div
          aria-hidden="true"
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            visual.containerClassName
          )}
        >
          <FrameworkIcon className="size-4" strokeWidth={1.9} />
        </div>
        <div className="min-w-0">
          <p className="break-all text-sm font-semibold text-foreground">
            {project?.name}
          </p>
          {project?.framework || project?.detectedFramework ? (
            <p className="truncate text-xs text-muted-foreground">
              {project.framework || project.detectedFramework}
            </p>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 break-words">{errorMessage}</p>
        </div>
      ) : null}

      <DialogFooter className="mt-1 sm:justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={isRestoring}
          onClick={onClose}
          className="min-h-11 bg-white sm:min-h-9 sm:min-w-24"
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={isRestoring}
          onClick={handleConfirm}
          className="min-h-11 gap-2 sm:min-h-9 sm:min-w-36"
        >
          {isRestoring ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Restoring…</span>
            </>
          ) : (
            <>
              <ArchiveRestore className="size-4" aria-hidden="true" />
              <span>Restore Project</span>
            </>
          )}
        </Button>
      </DialogFooter>
    </div>
  )
}

export const RestoreProjectDialog = ({
  project,
  open,
  onOpenChange,
  onRestored,
}) => (
  <Dialog
    open={open}
    onOpenChange={(nextOpen) => {
      if (!nextOpen) onOpenChange(false)
    }}
  >
    <DialogContent className="rounded-xl border border-border bg-card p-4 shadow-md sm:max-w-md sm:p-5 [&_[data-slot=dialog-footer]]:-mx-4 [&_[data-slot=dialog-footer]]:-mb-4 sm:[&_[data-slot=dialog-footer]]:-mx-5 sm:[&_[data-slot=dialog-footer]]:-mb-5">
      {open && project?.id ? (
        <RestoreProjectDialogContent
          key={project.id}
          project={project}
          onClose={() => onOpenChange(false)}
          onRestored={onRestored}
        />
      ) : null}
    </DialogContent>
  </Dialog>
)

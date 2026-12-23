import { useRef, useState } from 'react'
import { AlertCircle, Archive, Loader2 } from 'lucide-react'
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
import { archiveProject } from '@/services/project.service'
import { getFrameworkVisual } from '@/utils/projectFormat'

const ArchiveProjectDialogContent = ({ project, onClose, onArchived }) => {
  const submissionLockRef = useRef(false)
  const [isArchiving, setIsArchiving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const visual = getFrameworkVisual(project?.framework || project?.detectedFramework)
  const FrameworkIcon = visual.icon

  const handleConfirm = async () => {
    if (submissionLockRef.current || isArchiving || !project?.id) return
    submissionLockRef.current = true
    setIsArchiving(true)
    setErrorMessage('')

    try {
      const updated = await archiveProject(project.id)
      toast.dismiss()
      toast.success('Project archived', {
        description: `"${updated.name}" moved to Archived Projects.`,
      })
      await onArchived?.(updated)
      onClose()
    } catch (error) {
      if (error?.canceled) return
      setErrorMessage(
        error?.message || 'Unable to archive this project right now. Please try again.'
      )
      toast.dismiss()
      toast.error('Could not archive project', {
        description:
          error?.message || 'Check your connection and try again.',
      })
    } finally {
      submissionLockRef.current = false
      setIsArchiving(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader className="pr-8">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-foreground"
          >
            <Archive className="size-5" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold leading-snug text-foreground">
              Archive this project?
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm leading-relaxed text-muted-foreground">
              This project will move to Archived Projects. Your source code and
              published website will remain unchanged. You can restore it anytime.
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
          disabled={isArchiving}
          onClick={onClose}
          className="min-h-11 bg-white sm:min-h-9 sm:min-w-24"
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={isArchiving}
          onClick={handleConfirm}
          className="min-h-11 gap-2 sm:min-h-9 sm:min-w-36"
        >
          {isArchiving ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Archiving…</span>
            </>
          ) : (
            <>
              <Archive className="size-4" aria-hidden="true" />
              <span>Archive Project</span>
            </>
          )}
        </Button>
      </DialogFooter>
    </div>
  )
}

export const ArchiveProjectDialog = ({
  project,
  open,
  onOpenChange,
  onArchived,
}) => (
  <Dialog
    open={open}
    onOpenChange={(nextOpen) => {
      if (!nextOpen) onOpenChange(false)
    }}
  >
    <DialogContent className="rounded-xl border border-border bg-card p-4 shadow-md sm:max-w-md sm:p-5 [&_[data-slot=dialog-footer]]:-mx-4 [&_[data-slot=dialog-footer]]:-mb-4 sm:[&_[data-slot=dialog-footer]]:-mx-5 sm:[&_[data-slot=dialog-footer]]:-mb-5">
      {open && project?.id ? (
        <ArchiveProjectDialogContent
          key={project.id}
          project={project}
          onClose={() => onOpenChange(false)}
          onArchived={onArchived}
        />
      ) : null}
    </DialogContent>
  </Dialog>
)

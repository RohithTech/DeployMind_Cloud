import { useEffect, useId, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Info, Loader2, RefreshCw } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { useProject } from '@/hooks/useProject'
import { updateProject } from '@/services/project.service'
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  projectUpdateSchema,
} from '@/validations/project.schema'

const toFormValues = (project) => ({
  name: typeof project?.name === 'string' ? project.name : '',
  description:
    typeof project?.description === 'string' ? project.description : '',
})

const buildEditPayload = (values, initialValues) => {
  const payload = {}
  const nextName = values.name.trim()
  const prevName = initialValues.name.trim()
  if (nextName !== prevName) {
    payload.name = nextName
  }

  const nextDescription = values.description.trim()
  const prevDescription = initialValues.description.trim()
  if (nextDescription !== prevDescription) {
    payload.description = nextDescription === '' ? null : nextDescription
  }

  return payload
}

const EditProjectFormContent = ({
  project,
  onClose,
  onUpdated,
}) => {
  const nameInputId = useId()
  const nameHelpId = useId()
  const nameErrorId = useId()
  const descInputId = useId()
  const descHelpId = useId()
  const descCountId = useId()
  const descErrorId = useId()

  const submissionLockRef = useRef(false)
  const [formError, setFormError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const detailQuery = useProject(project.id, {
    enabled: Boolean(project?.id),
    staleTime: 0,
  })

  // Prefer the freshly fetched MongoDB record when available so description is never stale/missing
  const hasDetailRecord = detailQuery.isSuccess && Boolean(detailQuery.data)
  const authoritativeProject = hasDetailRecord ? detailQuery.data : project
  const needsInitialDescription =
    !hasDetailRecord && project?.description === undefined
  const isHydrating =
    needsInitialDescription && detailQuery.isLoading
  const hydrationError =
    needsInitialDescription && detailQuery.isError && !detailQuery.error?.canceled
      ? detailQuery.error?.message || 'Unable to load project details.'
      : ''

  const initialValues = toFormValues(authoritativeProject)
  const syncedKeyRef = useRef(
    hasDetailRecord ? `detail:${detailQuery.data.id}:${detailQuery.data.updatedAt ?? ''}` : `list:${project.id}`
  )

  const {
    register,
    handleSubmit,
    control,
    reset,
    setError,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(projectUpdateSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: initialValues,
  })

  // Sync form when authoritative detail finishes loading, without overwriting active user edits
  useEffect(() => {
    if (!hasDetailRecord) return
    const nextKey = `detail:${detailQuery.data.id}:${detailQuery.data.updatedAt ?? ''}`
    if (syncedKeyRef.current === nextKey) return
    if (isDirty) return
    syncedKeyRef.current = nextKey
    reset(toFormValues(detailQuery.data))
  }, [hasDetailRecord, detailQuery.data, isDirty, reset])

  const watchedName = useWatch({ control, name: 'name' }) ?? ''
  const watchedDescription = useWatch({ control, name: 'description' }) ?? ''

  const hasChanges =
    watchedName.trim() !== initialValues.name.trim() ||
    watchedDescription.trim() !== initialValues.description.trim()

  const descriptionLength = watchedDescription.length
  const isOverLimit = descriptionLength > PROJECT_DESCRIPTION_MAX_LENGTH
  const hasLinkedRepo = Boolean(
    authoritativeProject?.github?.repositoryUrl ||
      authoritativeProject?.githubUrl ||
      authoritativeProject?.github?.name ||
      authoritativeProject?.githubRepoName
  )

  const onSubmit = async (values) => {
    if (submissionLockRef.current || isHydrating || hydrationError) return

    const payload = buildEditPayload(values, initialValues)
    if (Object.keys(payload).length === 0) {
      onClose()
      return
    }

    submissionLockRef.current = true
    setIsSaving(true)
    setFormError('')

    try {
      const updated = await updateProject(project.id, payload)
      toast.dismiss()
      toast.success('Project updated', {
        description: `Saved changes to "${updated.name}".`,
      })
      await onUpdated?.(updated)
      onClose()
    } catch (error) {
      if (error?.canceled) return

      if (error?.field === 'name' || error?.field === 'description') {
        setError(
          error.field,
          {
            type: 'server',
            message: error.message,
          },
          { shouldFocus: true }
        )
        return
      }

      setFormError(
        error?.message || 'Unable to save your changes. Please try again.'
      )
      toast.dismiss()
      toast.error('Could not update project', {
        description:
          error?.message || 'Check your connection and try saving again.',
      })
    } finally {
      submissionLockRef.current = false
      setIsSaving(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      className="flex min-w-0 flex-col gap-4"
    >
      <DialogHeader className="pr-8">
        <DialogTitle className="text-lg font-semibold text-foreground">
          Edit project
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          Update your project name and description.
        </DialogDescription>
      </DialogHeader>

      {isHydrating ? (
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 py-2"
        >
          <span className="sr-only">Loading current project details</span>
          <div className="h-10 w-full animate-pulse rounded-lg bg-secondary" />
          <div className="h-24 w-full animate-pulse rounded-lg bg-secondary" />
        </div>
      ) : hydrationError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-lg border border-destructive/25 bg-destructive/5 p-3.5 text-sm text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">{hydrationError}</p>
          </div>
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
      ) : (
        <div className="space-y-4">
          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <p className="min-w-0 break-words">{formError}</p>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor={nameInputId}
              className="block text-sm font-medium text-foreground"
            >
              Project name
            </label>
            <Input
              id={nameInputId}
              type="text"
              autoComplete="off"
              autoFocus
              maxLength={100}
              disabled={isSaving}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? `${nameErrorId} ${nameHelpId}` : nameHelpId}
              className="h-11 bg-white text-base md:h-10 md:text-sm"
              {...register('name')}
            />
            {errors.name ? (
              <p
                id={nameErrorId}
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {errors.name.message}
              </p>
            ) : null}
            <p id={nameHelpId} className="text-xs text-muted-foreground">
              1–100 characters. Starts with a letter or number; spaces, dots, underscores, and hyphens are allowed.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor={descInputId}
                className="block text-sm font-medium text-foreground"
              >
                Description{' '}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </label>
              <span
                id={descCountId}
                aria-live="polite"
                className={`text-xs tabular-nums ${
                  isOverLimit ? 'font-medium text-destructive' : 'text-muted-foreground'
                }`}
              >
                {descriptionLength} / {PROJECT_DESCRIPTION_MAX_LENGTH}
              </span>
            </div>
            <Textarea
              id={descInputId}
              rows={3}
              maxLength={PROJECT_DESCRIPTION_MAX_LENGTH}
              disabled={isSaving}
              placeholder="Briefly describe what this project does"
              aria-invalid={Boolean(errors.description)}
              aria-describedby={
                errors.description
                  ? `${descErrorId} ${descHelpId} ${descCountId}`
                  : `${descHelpId} ${descCountId}`
              }
              className="min-h-24 resize-y bg-white text-base md:text-sm"
              {...register('description')}
            />
            {errors.description ? (
              <p
                id={descErrorId}
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {errors.description.message}
              </p>
            ) : null}
            <p id={descHelpId} className="text-xs text-muted-foreground">
              Clear this field to remove the saved description.
            </p>
          </div>

          {hasLinkedRepo ? (
            <div className="flex items-start gap-2 rounded-lg border border-violet-100 bg-accent/60 px-3 py-2.5 text-xs leading-relaxed text-foreground">
              <Info
                className="mt-0.5 size-3.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <p>
                Renaming updates your project name and slug in DeployMind only.
                Your linked GitHub repository and hosted service name will stay
                unchanged.
              </p>
            </div>
          ) : null}
        </div>
      )}

      <DialogFooter className="mt-1 sm:justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={isSaving}
          onClick={onClose}
          className="min-h-11 bg-white sm:min-h-9 sm:min-w-24"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!hasChanges || isSaving || isHydrating || Boolean(hydrationError)}
          className="min-h-11 gap-2 sm:min-h-9 sm:min-w-32"
        >
          {isSaving ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Saving…</span>
            </>
          ) : (
            'Save Changes'
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}

export const EditProjectDialog = ({
  project,
  open,
  onOpenChange,
  onUpdated,
}) => {
  const handleClose = () => {
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onOpenChange(false)
      }}
    >
      <DialogContent className="rounded-xl border border-border bg-card p-4 shadow-md sm:max-w-lg sm:p-5 [&_[data-slot=dialog-footer]]:-mx-4 [&_[data-slot=dialog-footer]]:-mb-4 sm:[&_[data-slot=dialog-footer]]:-mx-5 sm:[&_[data-slot=dialog-footer]]:-mb-5">
        {open && project?.id ? (
          <EditProjectFormContent
            key={project.id}
            project={project}
            onClose={handleClose}
            onUpdated={onUpdated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

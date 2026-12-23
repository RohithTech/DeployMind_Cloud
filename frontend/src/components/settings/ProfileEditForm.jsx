import { useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2 } from 'lucide-react'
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
import { useAuth } from '@/hooks/useAuth'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { updateProfile } from '@/services/auth.service'
import { profileUpdateSchema } from '@/validations/auth.schema'

export const ProfileEditForm = ({ user, onCancel, onProfileSaved }) => {
  const { setUser } = useAuth()
  const [formError, setFormError] = useState('')
  const submissionLockRef = useRef(false)
  const initialName = user?.name || ''
  const {
    register,
    handleSubmit,
    control,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(profileUpdateSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: { name: initialName },
  })
  const currentName = useWatch({ control, name: 'name' }) || ''
  const hasChanges = currentName.trim() !== initialName.trim()
  const { isBlocked, stayHere, leavePage } = useUnsavedChanges({
    isDirty: hasChanges,
  })

  const onSubmit = async (values) => {
    if (submissionLockRef.current) return
    submissionLockRef.current = true
    setFormError('')

    try {
      const result = await updateProfile(values)
      setUser(result.user)
      reset({ name: result.user.name || values.name })
      toast.dismiss()
      toast.success('Profile updated')
      onProfileSaved(result.user)
    } catch (error) {
      if (error?.field === 'name') {
        setError('name', {
          type: 'server',
          message: error.message,
        })
        return
      }

      setFormError(error?.message || 'Unable to save your profile. Please try again.')
      toast.dismiss()
      toast.error('Profile update failed', {
        description:
          error?.message || 'Check your connection and try saving again.',
      })
    } finally {
      submissionLockRef.current = false
    }
  }

  const handleCancel = () => {
    reset({ name: initialName })
    setFormError('')
    onCancel()
  }

  const role = user?.role
    ? `${user.role.charAt(0).toUpperCase()}${user.role.slice(1)}`
    : 'Not available'
  const status = user?.status
    ? `${user.status.charAt(0).toUpperCase()}${user.status.slice(1)}`
    : 'Not available'

  return (
    <>
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p>{formError}</p>
              <Button
                type="button"
                variant="link"
                disabled={isSubmitting}
                onClick={handleSubmit(onSubmit)}
                className="mt-1 min-h-8 px-0 text-destructive"
              >
                Try again
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="settings-profile-name"
            className="block text-sm font-medium text-foreground"
          >
            Full name
          </label>
          <Input
            id="settings-profile-name"
            type="text"
            autoComplete="name"
            autoFocus
            maxLength={80}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'settings-profile-name-error' : 'settings-profile-name-help'}
            className="h-11 bg-white text-base md:text-sm"
            {...register('name')}
          />
          {errors.name ? (
            <p
              id="settings-profile-name-error"
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {errors.name.message}
            </p>
          ) : (
            <p
              id="settings-profile-name-help"
              className="text-xs text-muted-foreground"
            >
              Use 2–80 characters. This name appears across your account.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="settings-profile-email"
            className="block text-sm font-medium text-foreground"
          >
            Email address
          </label>
          <Input
            id="settings-profile-email"
            type="email"
            value={user?.email || ''}
            readOnly
            aria-readonly="true"
            aria-describedby="settings-profile-email-help"
            className="h-11 bg-secondary/60 text-base md:text-sm"
          />
          <p
            id="settings-profile-email-help"
            className="text-xs text-muted-foreground"
          >
            Email changes aren’t supported for this account.
          </p>
        </div>

        <dl className="grid gap-3 rounded-lg border border-border bg-secondary/30 p-3 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">Role</dt>
            <dd className="mt-1 text-sm font-medium text-foreground">{role}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-medium text-muted-foreground">
              Account status
            </dt>
            <dd className="mt-1 text-sm font-medium text-foreground">{status}</dd>
          </div>
        </dl>

        <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={handleCancel}
            className="min-h-11 bg-white sm:min-w-28"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!hasChanges || isSubmitting}
            className="min-h-11 gap-2 sm:min-w-36"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Saving…</span>
              </>
            ) : (
              'Save Changes'
            )}
          </Button>
        </div>
      </form>

      <Dialog
        open={isBlocked}
        onOpenChange={(open) => {
          if (!open) stayHere()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard your changes?</DialogTitle>
            <DialogDescription>
              Your profile changes haven&apos;t been saved.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={stayHere}
              className="min-h-11"
            >
              Keep editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isSubmitting}
              onClick={leavePage}
              className="min-h-11"
            >
              Discard changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

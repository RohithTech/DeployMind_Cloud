import { useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, ShieldCheck } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { Button } from '@/components/ui/button'
import { changePassword as changePasswordRequest } from '@/services/auth.service'
import { invalidateSession } from '@/services/session.service'
import { broadcastAuthEvent } from '@/services/sessionSync'
import { changePasswordSchema } from '@/validations/auth.schema'

const FIELD_NAMES = new Set([
  'currentPassword',
  'newPassword',
  'confirmPassword',
])

export const ChangePasswordForm = () => {
  const navigate = useNavigate()
  const [formError, setFormError] = useState('')
  const submissionLockRef = useRef(false)
  const {
    register,
    handleSubmit,
    control,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  })
  const newPassword = useWatch({ control, name: 'newPassword' }) || ''

  const onSubmit = async (values) => {
    if (submissionLockRef.current) return
    submissionLockRef.current = true
    setFormError('')

    try {
      await changePasswordRequest(values)
      reset({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      })
      invalidateSession({ notify: false })
      broadcastAuthEvent('SESSION_REVOKED')
      toast.dismiss()
      toast.success('Password updated successfully. Please sign in again.')
      navigate('/login', { replace: true })
    } catch (error) {
      const field =
        error?.field === 'password' ? 'newPassword' : error?.field

      if (FIELD_NAMES.has(field)) {
        setError(
          field,
          {
            type: 'server',
            message: error.message,
          },
          { shouldFocus: true }
        )
        return
      }

      const isUncertainRequest =
        error?.code === 'NETWORK_ERROR' || error?.code === 'REQUEST_TIMEOUT'
      setFormError(
        isUncertainRequest
          ? `${error.message} The request may have completed; confirm which password works at sign-in before trying again.`
          : error?.message || 'Unable to update your password. Please try again.'
      )
    } finally {
      submissionLockRef.current = false
    }
  }

  const handleCancel = () => {
    reset({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    })
    clearErrors()
    setFormError('')
  }

  const newPasswordDescriptions = [
    'change-password-new-password-help',
    newPassword ? 'change-password-strength' : null,
    errors.newPassword ? 'change-password-new-password-error' : null,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <header className="flex items-start gap-3 border-b border-border bg-gradient-to-r from-violet-50 via-violet-50/70 to-white px-4 py-4 sm:px-6 sm:py-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-violet-100 bg-white text-primary shadow-sm">
          <ShieldCheck className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground sm:text-lg">
            Change password
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Update your password to keep your account secure.
          </p>
        </div>
      </header>

      <form
        noValidate
        onSubmit={handleSubmit(onSubmit)}
        className="space-y-4 p-4 sm:p-6"
      >
        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">{formError}</p>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="settings-current-password"
            className="block text-sm font-medium text-foreground"
          >
            Current password
          </label>
          <PasswordInput
            id="settings-current-password"
            appearance="light"
            autoComplete="current-password"
            disabled={isSubmitting}
            aria-invalid={Boolean(errors.currentPassword)}
            aria-describedby={
              errors.currentPassword
                ? 'settings-current-password-error'
                : 'settings-current-password-help'
            }
            {...register('currentPassword')}
          />
          {errors.currentPassword ? (
            <p
              id="settings-current-password-error"
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {errors.currentPassword.message}
            </p>
          ) : (
            <p
              id="settings-current-password-help"
              className="text-xs text-muted-foreground"
            >
              Enter the password you currently use to sign in.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="settings-new-password"
            className="block text-sm font-medium text-foreground"
          >
            New password
          </label>
          <PasswordInput
            id="settings-new-password"
            appearance="light"
            autoComplete="new-password"
            disabled={isSubmitting}
            aria-invalid={Boolean(errors.newPassword)}
            aria-describedby={newPasswordDescriptions}
            {...register('newPassword')}
          />
          <p
            id="change-password-new-password-help"
            className="text-xs text-muted-foreground"
          >
            Use at least 12 characters with varied characters, or a strong
            multi-word passphrase.
          </p>
          <PasswordStrength
            id="change-password-strength"
            password={newPassword}
            appearance="light"
          />
          {errors.newPassword ? (
            <p
              id="change-password-new-password-error"
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {errors.newPassword.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="settings-confirm-password"
            className="block text-sm font-medium text-foreground"
          >
            Confirm new password
          </label>
          <PasswordInput
            id="settings-confirm-password"
            appearance="light"
            autoComplete="new-password"
            disabled={isSubmitting}
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={
              errors.confirmPassword
                ? 'settings-confirm-password-error'
                : 'settings-confirm-password-help'
            }
            {...register('confirmPassword')}
          />
          {errors.confirmPassword ? (
            <p
              id="settings-confirm-password-error"
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {errors.confirmPassword.message}
            </p>
          ) : (
            <p
              id="settings-confirm-password-help"
              className="text-xs text-muted-foreground"
            >
              Re-enter your new password exactly.
            </p>
          )}
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-violet-100 bg-accent/70 px-3.5 py-3 text-sm leading-relaxed text-foreground">
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <p>
            Changing your password will sign you out of your existing sessions.
            You&apos;ll need to sign in again.
          </p>
        </div>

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
            disabled={isSubmitting}
            className="min-h-11 gap-2 sm:min-w-36"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Updating…</span>
              </>
            ) : (
              'Update Password'
            )}
          </Button>
        </div>
      </form>
    </article>
  )
}

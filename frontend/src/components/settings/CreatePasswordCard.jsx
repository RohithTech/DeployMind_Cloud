import { useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { Button } from '@/components/ui/button'
import {
  createFirstPassword,
  startGooglePasswordCreateReauth,
} from '@/services/auth.service'
import { invalidateSession } from '@/services/session.service'
import { broadcastAuthEvent } from '@/services/sessionSync'
import { createPasswordSchema } from '@/validations/auth.schema'

const FIELD_NAMES = new Set(['newPassword', 'confirmPassword'])

export const CreatePasswordCard = ({ reauthVerified = false, onResetReauth }) => {
  const navigate = useNavigate()
  const [isStartingReauth, setIsStartingReauth] = useState(false)
  const [reauthError, setReauthError] = useState('')
  const [formError, setFormError] = useState('')
  const submissionLockRef = useRef(false)

  const {
    register,
    handleSubmit,
    control,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createPasswordSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      newPassword: '',
      confirmPassword: '',
    },
  })

  const newPassword = useWatch({ control, name: 'newPassword' }) || ''

  const handleStartReauth = async () => {
    if (isStartingReauth) return
    setIsStartingReauth(true)
    setReauthError('')

    try {
      const { authorizationUrl } = await startGooglePasswordCreateReauth()
      window.location.assign(authorizationUrl)
    } catch (error) {
      setReauthError(
        error?.message || 'Unable to start Google verification. Please try again.'
      )
      setIsStartingReauth(false)
    }
  }

  const onSubmit = async (values) => {
    if (submissionLockRef.current) return
    submissionLockRef.current = true
    setFormError('')

    try {
      await createFirstPassword(values)
      reset({ newPassword: '', confirmPassword: '' })
      invalidateSession({ notify: false })
      broadcastAuthEvent('SESSION_REVOKED')
      toast.dismiss()
      toast.success('Password created successfully. Please sign in again.')
      navigate('/login', { replace: true })
    } catch (error) {
      const field = error?.field === 'password' ? 'newPassword' : error?.field
      if (FIELD_NAMES.has(field)) {
        setError(
          field,
          { type: 'server', message: error.message },
          { shouldFocus: true }
        )
        return
      }

      if (
        error?.code === 'SECURITY_GRANT_REQUIRED' ||
        error?.code === 'SECURITY_GRANT_INVALID' ||
        error?.code === 'SECURITY_GRANT_MISMATCH' ||
        error?.code === 'SECURITY_GRANT_EXPIRED'
      ) {
        onResetReauth?.()
      }

      setFormError(
        error?.message || 'Unable to create your password. Please try again.'
      )
    } finally {
      submissionLockRef.current = false
    }
  }

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <header className="flex items-start gap-3 border-b border-border bg-gradient-to-r from-accent via-card to-card px-4 py-4 sm:px-6 sm:py-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-card text-primary shadow-xs">
          <KeyRound className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground sm:text-lg">
            Create password
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Add a local password so you can also sign in with your email and
            password alongside Google.
          </p>
        </div>
      </header>

      <div className="space-y-4 p-4 sm:p-6">
        {!reauthVerified ? (
          <>
            {reauthError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="min-w-0 break-words">{reauthError}</p>
              </div>
            ) : null}

            <div className="flex items-start gap-2.5 rounded-lg border border-primary/20 bg-accent/60 px-3.5 py-3 text-sm leading-relaxed text-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <p>
                For your security, verify your identity with Google before
                creating a password. You won&apos;t need a current password.
              </p>
            </div>

            <div className="flex justify-end border-t border-border pt-4">
              <Button
                type="button"
                disabled={isStartingReauth}
                onClick={handleStartReauth}
                className="min-h-11 gap-2 sm:min-w-44"
              >
                {isStartingReauth ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Redirecting…</span>
                  </>
                ) : (
                  'Create Password'
                )}
              </Button>
            </div>
          </>
        ) : (
          <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {formError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="min-w-0 break-words">{formError}</p>
              </div>
            ) : null}

            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 text-sm text-emerald-900">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>
                Google identity verified. Set a strong password below to enable
                email &amp; password sign-in.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-password-new"
                className="block text-sm font-medium text-foreground"
              >
                New password
              </label>
              <PasswordInput
                id="create-password-new"
                appearance="light"
                autoComplete="new-password"
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.newPassword)}
                {...register('newPassword')}
              />
              <PasswordStrength
                id="create-password-strength"
                password={newPassword}
                appearance="light"
              />
              {errors.newPassword ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.newPassword.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-password-confirm"
                className="block text-sm font-medium text-foreground"
              >
                Confirm new password
              </label>
              <PasswordInput
                id="create-password-confirm"
                appearance="light"
                autoComplete="new-password"
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.confirmPassword)}
                {...register('confirmPassword')}
              />
              {errors.confirmPassword ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.confirmPassword.message}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => {
                  reset({ newPassword: '', confirmPassword: '' })
                  setFormError('')
                  onResetReauth?.()
                }}
                className="min-h-11 sm:min-w-28"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting}
                className="min-h-11 gap-2 sm:min-w-40"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  'Save Password'
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </article>
  )
}

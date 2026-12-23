import { useEffect, useState } from 'react'
import { Link, Navigate, useOutletContext } from 'react-router-dom'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  Loader2,
  LockKeyhole,
} from 'lucide-react'
import { toast } from 'sonner'
import { AuthCard } from '@/components/auth/AuthCard'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'
import { resetPassword } from '@/services/auth.service'
import { invalidateSession } from '@/services/session.service'
import { broadcastAuthEvent } from '@/services/sessionSync'
import { resetPasswordSchema } from '@/validations/auth.schema'

export const ResetPassword = () => {
  const outletContext = useOutletContext()
  const resetToken = outletContext?.resetToken || ''
  const clearRecoveryState = outletContext?.clearRecoveryState
  const setRecoveryRedirectMessage = outletContext?.setRecoveryRedirectMessage

  const [isSuccess, setIsSuccess] = useState(false)
  const [formError, setFormError] = useState('')
  const [isTokenInvalid, setIsTokenInvalid] = useState(false)

  const {
    register,
    handleSubmit,
    control,
    trigger,
    setError,
    resetField,
    formState: { errors, isSubmitting, dirtyFields, isSubmitted },
  } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      newPassword: '',
      confirmPassword: '',
    },
  })

  const newPasswordValue = useWatch({ control, name: 'newPassword' }) || ''

  useEffect(() => {
    if (dirtyFields.confirmPassword || isSubmitted) {
      trigger('confirmPassword')
    }
  }, [newPasswordValue, dirtyFields.confirmPassword, isSubmitted, trigger])

  useEffect(() => {
    if (!resetToken && !isSuccess) {
      setRecoveryRedirectMessage?.(
        'Your password reset session is missing or expired. Please request a new verification code.'
      )
    }
  }, [resetToken, isSuccess, setRecoveryRedirectMessage])

  if (!resetToken && !isSuccess) {
    return <Navigate to="/forgot-password" replace />
  }

  const onSubmit = async (values) => {
    setFormError('')
    setIsTokenInvalid(false)

    try {
      await resetPassword({
        resetToken,
        newPassword: values.newPassword,
        confirmPassword: values.confirmPassword,
      })

      resetField('newPassword')
      resetField('confirmPassword')

      // Clear recovery data & any stale auth state; notify sibling tabs (non-sensitive event only)
      clearRecoveryState?.()
      invalidateSession({ notify: false })
      broadcastAuthEvent('SESSION_REVOKED')

      setIsSuccess(true)
      toast.dismiss()
      toast.success('Password reset successful', {
        description: 'You can now sign in with your new password.',
      })
    } catch (error) {
      const code = error?.code || null
      if (
        code === 'INVALID_RESET_TOKEN' ||
        code === 'INVALID_OR_EXPIRED_RESET_TOKEN'
      ) {
        setIsTokenInvalid(true)
        setFormError(error.message)
        return
      }

      if (error?.field) {
        setError(error.field, {
          type: 'server',
          message: error.message,
        })
        return
      }

      setFormError(
        error?.message || 'Unable to reset password. Please try again.'
      )
      if (error?.status === 0 || error?.status === 429 || error?.status >= 500) {
        toast.dismiss()
        toast.error('Password reset failed', {
          description: error?.message || 'Please try again shortly.',
        })
      }
    }
  }

  return (
    <AuthCard className="p-5 sm:p-8">
      {/* Brand Logo */}
      <div className="mb-5 flex items-center sm:mb-6">
        <BrandLogo asLink={false} size="lg" />
      </div>

      {isSuccess ? (
        <div className="py-2 text-center">
          <div className="mx-auto mb-4 inline-flex size-14 items-center justify-center rounded-2xl border border-emerald-300/30 bg-emerald-500/20 text-emerald-300">
            <CircleCheck className="size-7" aria-hidden="true" />
          </div>
          <h1 className="text-[26px] font-bold leading-tight tracking-tight text-white sm:text-[28px]">
            Password reset successful
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
            You can now sign in with your new password.
          </p>
          <Button
            asChild
            className="dm-auth-btn group mt-6 h-12 w-full rounded-xl border-0 text-[15px] font-semibold sm:text-base"
          >
            <Link to="/login">
              <span>Back to sign in</span>
              <ArrowRight
                className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      ) : (
        <>
          <header className="mb-5 sm:mb-6">
            <div className="mb-3.5 inline-flex size-11 items-center justify-center rounded-xl border border-violet-300/25 bg-violet-500/20 text-violet-200">
              <LockKeyhole className="size-5" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[28px] md:text-[30px]">
              Create a new password
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
              Choose a strong password for your account.
            </p>
          </header>

          {formError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300/35 bg-amber-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="space-y-1">
                <p className="break-words">{formError}</p>
                {isTokenInvalid ? (
                  <Link
                    to="/forgot-password"
                    className="inline-block font-semibold text-amber-200 underline underline-offset-2 hover:text-white"
                  >
                    Request a new verification code
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="reset-new-password"
                className="block text-sm font-medium text-slate-100"
              >
                New password
              </label>
              <PasswordInput
                id="reset-new-password"
                autoComplete="new-password"
                disabled={isSubmitting || isTokenInvalid}
                placeholder="Enter your new password"
                aria-invalid={Boolean(errors.newPassword)}
                aria-describedby={
                  [
                    errors.newPassword ? 'reset-new-password-error' : null,
                    newPasswordValue ? 'reset-password-strength' : null,
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                className="h-11 sm:h-12"
                {...register('newPassword')}
              />
              <PasswordStrength
                id="reset-password-strength"
                password={newPasswordValue}
              />
              {errors.newPassword ? (
                <p
                  id="reset-new-password-error"
                  role="alert"
                  className="text-xs font-medium text-red-300"
                >
                  {errors.newPassword.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reset-confirm-password"
                className="block text-sm font-medium text-slate-100"
              >
                Confirm new password
              </label>
              <PasswordInput
                id="reset-confirm-password"
                autoComplete="new-password"
                disabled={isSubmitting || isTokenInvalid}
                placeholder="Re-enter your new password"
                aria-invalid={Boolean(errors.confirmPassword)}
                aria-describedby={
                  errors.confirmPassword ? 'reset-confirm-password-error' : undefined
                }
                className="h-11 sm:h-12"
                {...register('confirmPassword')}
              />
              {errors.confirmPassword ? (
                <p
                  id="reset-confirm-password-error"
                  role="alert"
                  className="text-xs font-medium text-red-300"
                >
                  {errors.confirmPassword.message}
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              disabled={isSubmitting || isTokenInvalid}
              className="dm-auth-btn group h-11 w-full rounded-xl border-0 text-[15px] font-semibold sm:h-12 sm:text-base focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>Resetting password...</span>
                </>
              ) : (
                <>
                  <span>Reset password</span>
                  <ArrowRight
                    className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </>
              )}
            </Button>
          </form>

          <footer className="mt-5 text-center text-sm sm:mt-6">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 rounded-sm font-medium text-slate-300 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back to sign in</span>
            </Link>
          </footer>
        </>
      )}
    </AuthCard>
  )
}

export default ResetPassword

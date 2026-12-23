import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useOutletContext } from 'react-router-dom'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Info,
  Loader2,
  MailCheck,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { AuthCard } from '@/components/auth/AuthCard'
import { OtpInput } from '@/components/auth/OtpInput'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'
import { useCountdown } from '@/hooks/useCountdown'
import { resendOtp, verifyOtp } from '@/services/auth.service'
import {
  PASSWORD_RESET_CONSTANTS,
  maskEmail,
  verifyOtpSchema,
} from '@/validations/auth.schema'

export const VerifyOtp = () => {
  const navigate = useNavigate()
  const outletContext = useOutletContext()
  const recoveryEmail = outletContext?.recoveryEmail || ''
  const recoveryExpiresIn =
    outletContext?.recoveryExpiresIn || PASSWORD_RESET_CONSTANTS.OTP_EXPIRY_SECONDS
  const recoveryResendCooldown =
    outletContext?.recoveryResendCooldown ||
    PASSWORD_RESET_CONSTANTS.OTP_RESEND_COOLDOWN_SECONDS
  const recoveryNotice = outletContext?.recoveryNotice || ''
  const setRecoveryRedirectMessage = outletContext?.setRecoveryRedirectMessage

  const [formError, setFormError] = useState('')
  const [statusErrorCode, setStatusErrorCode] = useState(null)
  const [isResending, setIsResending] = useState(false)

  // Authoritative backend-provided durations for expiry and resend cooldown
  const expiry = useCountdown(recoveryExpiresIn, { autoStart: Boolean(recoveryEmail) })
  const resend = useCountdown(recoveryResendCooldown, { autoStart: Boolean(recoveryEmail) })

  const {
    control,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(verifyOtpSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      otp: '',
    },
  })

  useEffect(() => {
    if (!recoveryEmail) {
      setRecoveryRedirectMessage?.(
        'Please enter your email address to request a verification code.'
      )
    }
  }, [recoveryEmail, setRecoveryRedirectMessage])

  if (!recoveryEmail) {
    return <Navigate to="/forgot-password" replace />
  }

  const maskedEmail = maskEmail(recoveryEmail)
  const isMaxAttemptsExceeded = statusErrorCode === 'OTP_MAX_ATTEMPTS_EXCEEDED'
  const isOtpExpired = expiry.isExpired || statusErrorCode === 'OTP_EXPIRED'
  const isVerifyDisabled = isSubmitting || isResending || isOtpExpired || isMaxAttemptsExceeded

  const onSubmit = async (values) => {
    if (isOtpExpired || isMaxAttemptsExceeded) return
    setFormError('')
    setStatusErrorCode(null)

    try {
      const result = await verifyOtp({
        email: recoveryEmail,
        otp: values.otp,
      })

      resetField('otp')

      // Store short-lived single-use resetToken strictly in non-persisted memory
      outletContext?.setResetSession?.({
        token: result.resetToken,
      })

      toast.dismiss()
      toast.success('Verification code accepted', {
        description: 'Please choose a new password for your account.',
      })

      navigate('/reset-password')
    } catch (error) {
      const code = error?.code || null
      setStatusErrorCode(code)

      if (code === 'OTP_EXPIRED' || code === 'OTP_MAX_ATTEMPTS_EXCEEDED') {
        resetField('otp')
        if (code === 'OTP_EXPIRED') {
          expiry.reset()
        }
        setFormError(error.message)
        return
      }

      if (error?.field === 'otp') {
        setError('otp', {
          type: 'server',
          message: error.message,
        })
        return
      }

      setFormError(error?.message || 'Unable to verify code. Please try again.')
      if (error?.status === 0 || error?.status === 429 || error?.status >= 500) {
        toast.dismiss()
        toast.error('Verification failed', {
          description: error?.message || 'Please try again shortly.',
        })
      }
    }
  }

  const handleResend = async () => {
    if (resend.isRunning || isResending || isSubmitting) return
    setIsResending(true)
    setFormError('')

    try {
      const result = await resendOtp({ email: recoveryEmail })
      const nextExpiry =
        result.expiresIn || PASSWORD_RESET_CONSTANTS.OTP_EXPIRY_SECONDS
      const nextCooldown = PASSWORD_RESET_CONSTANTS.OTP_RESEND_COOLDOWN_SECONDS

      setStatusErrorCode(null)
      resetField('otp')
      outletContext?.updateRecoveryTimers?.({
        expiresIn: nextExpiry,
        resendCooldown: nextCooldown,
        message: result.message,
      })
      expiry.start(nextExpiry)
      resend.start(nextCooldown)

      toast.dismiss()
      toast.success('Verification code sent', {
        description: result.message,
      })
    } catch (error) {
      const retryAfterSeconds = error?.details?.retryAfterSeconds
      if (
        error?.code === 'OTP_RESEND_COOLDOWN' &&
        typeof retryAfterSeconds === 'number' &&
        retryAfterSeconds > 0
      ) {
        resend.start(retryAfterSeconds)
      }

      setFormError(
        error?.message || 'Unable to resend verification code. Please try again.'
      )
      toast.dismiss()
      toast.error('Could not resend code', {
        description: error?.message || 'Please wait a moment and try again.',
      })
    } finally {
      setIsResending(false)
    }
  }

  return (
    <AuthCard className="p-5 sm:p-8 md:p-9">
      {/* Brand Logo */}
      <div className="mb-5 flex items-center sm:mb-6">
        <BrandLogo asLink={false} size="lg" />
      </div>

      {/* Icon Badge + Heading */}
      <header className="mb-5 sm:mb-6">
        <div className="mb-3.5 inline-flex size-11 items-center justify-center rounded-xl border border-violet-300/25 bg-violet-500/20 text-violet-200">
          <MailCheck className="size-5" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[28px] md:text-[30px]">
          Verify your email
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
          Enter the 6-digit verification code.
        </p>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300 sm:text-[13px]">
          <span>Sent to:</span>
          <span className="font-semibold text-white">{maskedEmail}</span>
          <Link
            to="/forgot-password"
            className="rounded-sm font-medium text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            Change email
          </Link>
        </div>
      </header>

      {/* Generic confirmation or error banners */}
      {isOtpExpired ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300/35 bg-amber-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            Verification code has expired. Please request a new code to continue.
          </p>
        </div>
      ) : formError ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-300/35 bg-red-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-red-100"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden="true" />
          <p className="break-words">{formError}</p>
        </div>
      ) : recoveryNotice ? (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-violet-300/30 bg-violet-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-violet-100"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-violet-300" aria-hidden="true" />
          <p>{recoveryNotice}</p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <div className="space-y-2">
          <label
            htmlFor="verify-otp-input"
            className="block text-sm font-medium text-slate-100"
          >
            Verification code
          </label>
          <Controller
            name="otp"
            control={control}
            render={({ field }) => (
              <OtpInput
                id="verify-otp-input"
                value={field.value}
                onChange={(value) => {
                  field.onChange(value)
                  if (formError) setFormError('')
                }}
                onBlur={field.onBlur}
                disabled={isOtpExpired || isMaxAttemptsExceeded || isSubmitting}
                invalid={Boolean(errors.otp)}
                describedBy={
                  [
                    errors.otp ? 'verify-otp-error' : null,
                    'verify-otp-countdown',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
              />
            )}
          />

          {errors.otp ? (
            <p
              id="verify-otp-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.otp.message}
            </p>
          ) : null}

          <div
            id="verify-otp-countdown"
            aria-live="polite"
            className="flex items-center justify-between gap-2 pt-0.5 text-xs text-slate-300/85"
          >
            <span>
              {isOtpExpired ? (
                <span className="font-medium text-amber-300">Code expired</span>
              ) : (
                <>
                  Code expires in{' '}
                  <span className="font-semibold tabular-nums text-white">
                    {expiry.formatted}
                  </span>
                </>
              )}
            </span>
          </div>
        </div>

        <Button
          type="submit"
          disabled={isVerifyDisabled}
          className="dm-auth-btn group h-12 w-full rounded-xl border-0 text-[15px] font-semibold sm:text-base focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Verifying...</span>
            </>
          ) : (
            <>
              <span>Verify OTP</span>
              <ArrowRight
                className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </>
          )}
        </Button>
      </form>

      {/* Independent Resend Cooldown */}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5 text-center text-sm text-slate-300/90">
        <span>Didn&apos;t receive the code?</span>
        <button
          type="button"
          disabled={resend.isRunning || isResending || isSubmitting}
          onClick={handleResend}
          className="inline-flex items-center gap-1 rounded-sm font-semibold text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:text-slate-400"
        >
          {isResending ? (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              <span>Sending...</span>
            </>
          ) : resend.isRunning ? (
            <span className="tabular-nums">Resend in {resend.formatted}</span>
          ) : (
            <>
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>Resend OTP</span>
            </>
          )}
        </button>
      </div>

      <footer className="mt-6 text-center text-sm">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 rounded-sm font-medium text-slate-300 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to sign in</span>
        </Link>
      </footer>
    </AuthCard>
  )
}

export default VerifyOtp

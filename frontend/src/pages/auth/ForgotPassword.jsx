import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Loader2,
  Mail,
} from 'lucide-react'
import { toast } from 'sonner'
import { AuthCard } from '@/components/auth/AuthCard'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { forgotPassword } from '@/services/auth.service'
import { forgotPasswordSchema } from '@/validations/auth.schema'

export const ForgotPassword = () => {
  const navigate = useNavigate()
  const outletContext = useOutletContext()
  const [formError, setFormError] = useState('')

  const redirectMessage = outletContext?.recoveryRedirectMessage || ''
  const clearRedirectMessage = outletContext?.clearRecoveryRedirectMessage

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(forgotPasswordSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      email: outletContext?.recoveryEmail || '',
    },
  })

  useEffect(() => {
    if (redirectMessage) {
      setFormError(redirectMessage)
      clearRedirectMessage?.()
    }
  }, [redirectMessage, clearRedirectMessage])

  const onSubmit = async (values) => {
    setFormError('')
    const normalizedEmail = values.email.trim().toLowerCase()

    try {
      const result = await forgotPassword({ email: normalizedEmail })

      // Store email and authoritative backend expiresIn strictly in memory
      outletContext?.startRecovery?.({
        email: normalizedEmail,
        expiresIn: result.expiresIn,
        message: result.message,
      })

      toast.dismiss()
      toast.success('Verification code requested', {
        description: result.message,
      })

      navigate('/verify-otp')
    } catch (error) {
      if (error?.field) {
        setError(error.field, {
          type: 'server',
          message: error.message,
        })
        return
      }

      setFormError(
        error?.message || 'Unable to request a verification code. Please try again.'
      )
      if (error?.status === 0 || error?.status === 429 || error?.status >= 500) {
        toast.dismiss()
        toast.error('Request failed', {
          description: error?.message || 'Please wait a moment and try again.',
        })
      }
    }
  }

  return (
    <AuthCard>
      {/* Brand Logo */}
      <div className="mb-6 flex items-center sm:mb-7">
        <BrandLogo asLink={false} size="lg" />
      </div>

      {/* Icon Badge + Heading */}
      <header className="mb-6 sm:mb-7">
        <div className="mb-4 inline-flex size-11 items-center justify-center rounded-xl border border-violet-300/25 bg-violet-500/20 text-violet-200">
          <KeyRound className="size-5" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[28px] md:text-[30px]">
          Forgot your password?
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
          Enter your email address to receive a verification code.
        </p>
      </header>

      {formError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-300/35 bg-red-500/15 px-3.5 py-3 text-xs leading-relaxed text-red-100 sm:text-[13px]"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden="true" />
          <p className="break-words">{formError}</p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
        <div className="space-y-1.5">
          <label
            htmlFor="forgot-email"
            className="block text-sm font-medium text-slate-100"
          >
            Email address
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-slate-300/80"
              aria-hidden="true"
            />
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              disabled={isSubmitting}
              placeholder="Enter your email"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'forgot-email-error' : undefined}
              className="dm-auth-input h-12 rounded-xl border pr-4 pl-11 text-base md:text-base"
              {...register('email')}
            />
          </div>
          {errors.email ? (
            <p
              id="forgot-email-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.email.message}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          disabled={isSubmitting}
          className="dm-auth-btn group h-12 w-full rounded-xl border-0 text-[15px] font-semibold sm:text-base focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Sending OTP...</span>
            </>
          ) : (
            <>
              <span>Send OTP</span>
              <ArrowRight
                className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </>
          )}
        </Button>
      </form>

      <footer className="mt-6 text-center text-sm sm:mt-7">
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

export default ForgotPassword

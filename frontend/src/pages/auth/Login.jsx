import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, ArrowRight, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { AuthCard } from '@/components/auth/AuthCard'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { loginUser } from '@/services/auth.service'
import { retryServerLogout } from '@/services/session.service'
import { getSafeReturnPath } from '@/utils/authError'
import { loginSchema } from '@/validations/auth.schema'

export const Login = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const outletContext = useOutletContext()
  const { setSession, logoutUnconfirmed } = useAuth()
  const [formError, setFormError] = useState('')
  const [isRetryingLogout, setIsRetryingLogout] = useState(false)

  const prefillEmail = outletContext?.prefillEmail || ''
  const clearPrefillEmail = outletContext?.clearPrefillEmail

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      email: prefillEmail,
      password: '',
    },
  })

  // Apply and clear one-time in-memory prefill email safely (StrictMode-proof)
  useEffect(() => {
    if (prefillEmail) {
      setValue('email', prefillEmail, { shouldValidate: false })
      clearPrefillEmail?.()
    }
  }, [prefillEmail, setValue, clearPrefillEmail])

  const onSubmit = async (values) => {
    setFormError('')

    try {
      const result = await loginUser({
        email: values.email,
        password: values.password,
      })

      setSession({
        user: result.user,
        accessToken: result.accessToken,
      })

      resetField('password')

      toast.dismiss()
      toast.success('Signed in successfully', {
        description: `Welcome back, ${result.user.name || 'user'}.`,
      })

      const destination = getSafeReturnPath(location.state?.from, '/dashboard')
      navigate(destination, { replace: true })
    } catch (error) {
      if (error?.field) {
        setError(error.field, {
          type: 'server',
          message: error.message,
        })
        return
      }

      setFormError(error?.message || 'Unable to sign in. Please try again.')
      if (error?.status === 0 || error?.status === 429 || error?.status >= 500) {
        toast.dismiss()
        toast.error('Sign in failed', {
          description: error?.message || 'Please check your connection and try again.',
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

      {/* Heading & Supporting Copy */}
      <header className="mb-6 sm:mb-7">
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[30px] md:text-[32px]">
          Welcome back
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300/90 sm:text-[15px]">
          Sign in to manage your projects and deployments.
        </p>
      </header>

      {/* Unconfirmed server logout warning with safe retry */}
      {logoutUnconfirmed ? (
        <div
          role="alert"
          className="mb-5 flex flex-col gap-2 rounded-xl border border-amber-300/35 bg-amber-500/15 px-3.5 py-3 text-xs leading-relaxed text-amber-100 sm:text-[13px]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
            <p>
              You were signed out locally, but server-side logout could not be
              confirmed.
            </p>
          </div>
          <button
            type="button"
            disabled={isRetryingLogout}
            onClick={async () => {
              setIsRetryingLogout(true)
              try {
                const res = await retryServerLogout()
                if (res.ok) {
                  toast.success('Server session ended')
                } else {
                  toast.error('Retry failed', {
                    description:
                      res.error?.message || 'Unable to reach the server.',
                  })
                }
              } finally {
                setIsRetryingLogout(false)
              }
            }}
            className="self-start rounded-md border border-amber-200/30 bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/25 disabled:opacity-60"
          >
            {isRetryingLogout ? 'Retrying...' : 'Retry server logout'}
          </button>
        </div>
      ) : null}

      {/* Server / Auth Error Alert */}
      {formError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-300/35 bg-red-500/15 px-3.5 py-3 text-xs leading-relaxed text-red-100 sm:text-[13px]"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden="true" />
          <p className="break-words">{formError}</p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 sm:space-y-5">
        {/* Email Field */}
        <div className="space-y-1.5">
          <label
            htmlFor="login-email"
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
              id="login-email"
              type="email"
              autoComplete="email"
              disabled={isSubmitting}
              placeholder="Enter your email"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'login-email-error' : undefined}
              className="dm-auth-input h-12 rounded-xl border pr-4 pl-11 text-base md:text-base"
              {...register('email')}
            />
          </div>
          {errors.email ? (
            <p
              id="login-email-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.email.message}
            </p>
          ) : null}
        </div>

        {/* Password Field + Forgot Password */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-slate-100"
            >
              Password
            </label>
            <Link
              to="/forgot-password"
              className="rounded-sm text-xs font-medium text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 sm:text-[13px]"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            disabled={isSubmitting}
            placeholder="Enter your password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? 'login-password-error' : undefined}
            {...register('password')}
          />
          {errors.password ? (
            <p
              id="login-password-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.password.message}
            </p>
          ) : null}
        </div>

        {/* Primary Submit Button */}
        <div className="pt-1.5">
          <Button
            type="submit"
            disabled={isSubmitting}
            className="dm-auth-btn group h-12 w-full rounded-xl border-0 text-[15px] font-semibold sm:text-base focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Signing in...</span>
              </>
            ) : (
              <>
                <span>Sign in</span>
                <ArrowRight
                  className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Registration Link */}
      <footer className="mt-6 text-center text-sm text-slate-300/90 sm:mt-7">
        <span>Don&apos;t have an account? </span>
        <Link
          to="/register"
          className="rounded-sm font-semibold text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          Create account
        </Link>
      </footer>
    </AuthCard>
  )
}

export default Login

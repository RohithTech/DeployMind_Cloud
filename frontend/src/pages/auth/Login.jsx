import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react'
import { toast } from 'sonner'
import loginCloudInfra from '@/assets/images/login-cloud-infra.jpg'
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { loginUser } from '@/services/auth.service'
import { retryServerLogout } from '@/services/session.service'
import { getOAuthErrorMessage, getSafeReturnPath } from '@/utils/authError'
import { loginSchema } from '@/validations/auth.schema'
import '@/styles/login.css'

/**
 * DeployMind brand lockup styled with the cyan outlined cloud mark
 * used on the login screen. Scoped here to avoid changing the dashboard logo.
 */
const LoginBrandMark = () => (
  <div className="inline-flex items-center gap-2.5 select-none">
    <svg
      viewBox="0 0 36 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="h-7 w-9 shrink-0"
    >
      <path
        d="M9.75 22.5H26.4c3.6 0 6.5-2.72 6.5-6.08 0-3.03-2.37-5.54-5.44-6-1.08-3.8-4.7-6.58-9.01-6.58-4.53 0-8.3 3.07-9.18 7.16-3.16.43-5.6 2.98-5.6 6.08 0 3.38 2.9 5.42 6.08 5.42Z"
        stroke="#38BDF8"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m14.2 13.8-2.6 2.4 2.6 2.4m7.6-4.8 2.6 2.4-2.6 2.4m-2.7-6.2-2.2 7.6"
        stroke="#38BDF8"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#F8FAFC]">
      DeployMind
    </span>
  </div>
)

export const Login = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const outletContext = useOutletContext()
  const { setSession, logoutUnconfirmed } = useAuth()
  const [formError, setFormError] = useState('')
  const [isRetryingLogout, setIsRetryingLogout] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(false)

  const prefillEmail = outletContext?.prefillEmail || ''
  const clearPrefillEmail = outletContext?.clearPrefillEmail
  const oauthReturnTo = getSafeReturnPath(location.state?.from, '/dashboard')

  // Surface safe backend OAuth redirect error codes once and strip from URL
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const oauthErrorCode = params.get('oauthError')
    if (!oauthErrorCode) {
      return
    }

    const message = getOAuthErrorMessage(oauthErrorCode)
    if (message) {
      setFormError(message)
      toast.dismiss()
      toast.error('Google sign-in failed', {
        description: message,
      })
    }

    params.delete('oauthError')
    const nextSearch = params.toString()
    navigate(
      {
        pathname: location.pathname,
        search: nextSearch ? `?${nextSearch}` : '',
      },
      { replace: true, state: location.state }
    )
  }, [location.pathname, location.search, location.state, navigate])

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
    <div className="dm-login-shell min-h-dvh w-full overflow-x-clip text-[#F8FAFC] md:grid md:grid-cols-[50%_50%] lg:grid-cols-[53%_47%]">
      {/* Left Branding & 3D Cloud Infrastructure Illustration Section */}
      <aside className="dm-login-left relative">
        {/* Top-left DeployMind logo */}
        <div className="relative z-10 shrink-0">
          <LoginBrandMark />
        </div>

        {/* Center 3D Cloud Infrastructure Illustration (scales to available viewport height) */}
        <div className="dm-login-illustration-wrap pointer-events-none relative z-0">
          <img
            src={loginCloudInfra}
            alt="3D cloud infrastructure illustration showing a central glass cube connected to code, server, database, and deployment nodes"
            decoding="async"
            fetchPriority="high"
            className="dm-login-illustration select-none"
          />
        </div>

        {/* Bottom-left Headline & Supporting Text */}
        <div className="relative z-10 max-w-[520px] shrink-0">
          <h2 className="dm-login-headline font-bold text-[#F8FAFC]">
            <span className="block">From code to cloud.</span>
            <span className="block text-[#38BDF8]">In minutes, not hours.</span>
          </h2>
          <p className="dm-login-subtitle mt-2.5 text-[#94A3B8]">
            Upload, configure and deploy your projects from one workspace.
          </p>
        </div>
      </aside>

      {/* Right Login Form Section */}
      <main className="dm-login-right relative flex min-h-dvh w-full flex-col items-center justify-center md:min-h-0">
        <div className="w-full max-w-[420px]">
          {/* Mobile-only Brand Logo */}
          <div className="mb-7 flex justify-center md:hidden">
            <LoginBrandMark />
          </div>

          {/* 1. Heading & 2. Subheading */}
          <header className="mb-[clamp(1.25rem,2.6dvh,1.75rem)]">
            <h1 className="dm-login-heading font-bold text-[#F8FAFC]">
              Welcome back
            </h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-[#94A3B8] sm:text-[15px]">
              Sign in to manage your deployments.
            </p>
          </header>

          {/* Unconfirmed server logout warning with safe retry */}
          {logoutUnconfirmed ? (
            <div
              role="alert"
              className="mb-5 flex flex-col gap-2 rounded-lg border border-amber-300/35 bg-amber-500/15 px-3.5 py-3 text-xs leading-relaxed text-amber-100"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="mt-0.5 size-4 shrink-0 text-amber-300"
                  aria-hidden="true"
                />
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
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-400/35 bg-red-500/15 px-3.5 py-3 text-xs leading-relaxed text-red-100"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-red-300"
                aria-hidden="true"
              />
              <p className="break-words">{formError}</p>
            </div>
          ) : null}

          {/* 3. Full-width Google Sign-In Button */}
          <GoogleSignInButton disabled={isSubmitting} returnTo={oauthReturnTo} />

          {/* 4. Horizontal Divider */}
          <div className="my-[clamp(1rem,2.4dvh,1.5rem)] flex items-center gap-3.5" role="separator">
            <div className="h-px flex-1 bg-[#243244]" />
            <span className="shrink-0 text-[12.5px] font-medium text-[#94A3B8]">
              or continue with email
            </span>
            <div className="h-px flex-1 bg-[#243244]" />
          </div>

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-[clamp(0.75rem,1.8dvh,1rem)]">
            {/* 5. Email Label & 6. Email Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-[13px] font-medium text-[#F8FAFC]"
              >
                Email address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3.5 size-[17px] -translate-y-1/2 text-[#94A3B8]"
                  aria-hidden="true"
                />
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  disabled={isSubmitting}
                  placeholder="you@example.com"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? 'login-email-error' : undefined}
                  className="dm-login-input h-11 rounded-lg border pr-3.5 pl-10 text-[14px] md:text-[14px]"
                  {...register('email')}
                />
              </div>
              {errors.email ? (
                <p
                  id="login-email-error"
                  role="alert"
                  className="text-xs font-medium text-red-400"
                >
                  {errors.email.message}
                </p>
              ) : null}
            </div>

            {/* 7. Password Label & 8. Password Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-[13px] font-medium text-[#F8FAFC]"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3.5 size-[17px] -translate-y-1/2 text-[#94A3B8]"
                  aria-hidden="true"
                />
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  disabled={isSubmitting}
                  placeholder="Enter your password"
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={errors.password ? 'login-password-error' : undefined}
                  className="dm-login-input h-11 rounded-lg border pr-11 pl-10 text-[14px] md:text-[14px]"
                  {...register('password')}
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-[#94A3B8] transition-colors hover:text-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] disabled:pointer-events-none disabled:opacity-50"
                >
                  {showPassword ? (
                    <EyeOff className="size-[17px]" aria-hidden="true" />
                  ) : (
                    <Eye className="size-[17px]" aria-hidden="true" />
                  )}
                </button>
              </div>
              {errors.password ? (
                <p
                  id="login-password-error"
                  role="alert"
                  className="text-xs font-medium text-red-400"
                >
                  {errors.password.message}
                </p>
              ) : null}
            </div>

            {/* 9. Remember me checkbox & 10. Forgot password? link */}
            <div className="flex items-center justify-between gap-3 pt-0.5">
              <label
                htmlFor="login-remember"
                className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#94A3B8] select-none hover:text-[#CBD5E1]"
              >
                <input
                  id="login-remember"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                  disabled={isSubmitting}
                  className="dm-login-checkbox"
                />
                <span>Remember me</span>
              </label>
              <Link
                to="/forgot-password"
                className="rounded-sm text-[13px] font-medium text-[#94A3B8] transition-colors hover:text-[#38BDF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                Forgot password?
              </Link>
            </div>

            {/* 11. Full-width blue gradient Sign in button */}
            <div className="pt-2">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="dm-login-submit h-11 w-full rounded-lg border-0 text-[14.5px] font-semibold"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign in</span>
                    <ArrowRight className="size-[17px]" aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* 12. Registration Link */}
          <footer className="mt-[clamp(1rem,2.2dvh,1.5rem)] text-center text-[13px] text-[#94A3B8]">
            <span>New to DeployMind? </span>
            <Link
              to="/register"
              className="rounded-sm font-medium text-[#38BDF8] transition-colors hover:text-[#7DD3FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
            >
              Create account
            </Link>
          </footer>
        </div>
      </main>
    </div>
  )
}

export default Login

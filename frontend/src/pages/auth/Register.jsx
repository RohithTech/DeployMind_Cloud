import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, ArrowRight, Loader2, Mail, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { AuthCard } from '@/components/auth/AuthCard'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { registerUser } from '@/services/auth.service'
import { registerSchema } from '@/validations/auth.schema'

export const Register = () => {
  const navigate = useNavigate()
  const outletContext = useOutletContext()
  const [formError, setFormError] = useState('')

  const {
    register,
    handleSubmit,
    control,
    trigger,
    setError,
    resetField,
    formState: { errors, isSubmitting, dirtyFields, isSubmitted },
  } = useForm({
    resolver: zodResolver(registerSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    defaultValues: {
      name: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  })

  const passwordValue = useWatch({ control, name: 'password' }) || ''

  useEffect(() => {
    if (dirtyFields.confirmPassword || isSubmitted) {
      trigger('confirmPassword')
    }
  }, [passwordValue, dirtyFields.confirmPassword, isSubmitted, trigger])

  const onSubmit = async (values) => {
    setFormError('')

    try {
      const normalizedEmail = values.email.trim().toLowerCase()
      await registerUser({
        name: values.name,
        email: normalizedEmail,
        password: values.password,
        confirmPassword: values.confirmPassword,
      })

      resetField('password')
      resetField('confirmPassword')

      // Pass normalized email strictly via in-memory AuthLayout context for login prefill
      outletContext?.setPrefillEmail?.(normalizedEmail)

      toast.dismiss()
      toast.success('Account created successfully', {
        description: 'Please sign in with your new email and password.',
      })

      navigate('/login')
    } catch (error) {
      if (error?.field) {
        setError(error.field, {
          type: 'server',
          message: error.message,
        })
        return
      }

      toast.dismiss()
      setFormError(error?.message || 'Unable to create your account. Please try again.')
      toast.error('Registration failed', {
        description: error?.message || 'Please check your connection and try again.',
      })
    }
  }

  return (
    <AuthCard className="p-5 sm:p-7">
      {/* Brand Logo */}
      <div className="mb-4 flex items-center sm:mb-5">
        <BrandLogo asLink={false} size="lg" />
      </div>

      {/* Heading & Supporting Copy */}
      <header className="mb-4 sm:mb-5">
        <h1 className="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[28px] md:text-[30px]">
          Create your account
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-300/90">
          Start deploying and managing your projects.
        </p>
      </header>

      {/* Server / Network Error Alert */}
      {formError ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-300/35 bg-red-500/15 px-3.5 py-2.5 text-xs leading-relaxed text-red-100"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden="true" />
          <p className="break-words">{formError}</p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-3.5">
        {/* Full Name Field */}
        <div className="space-y-1">
          <label
            htmlFor="register-name"
            className="block text-sm font-medium text-slate-100"
          >
            Full name
          </label>
          <div className="relative">
            <UserRound
              className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-slate-300/80"
              aria-hidden="true"
            />
            <Input
              id="register-name"
              type="text"
              autoComplete="name"
              disabled={isSubmitting}
              placeholder="Enter your full name"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'register-name-error' : undefined}
              className="dm-auth-input h-11 rounded-xl border pr-4 pl-11 text-base sm:h-12 md:text-base"
              {...register('name')}
            />
          </div>
          {errors.name ? (
            <p
              id="register-name-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.name.message}
            </p>
          ) : null}
        </div>

        {/* Email Address Field */}
        <div className="space-y-1">
          <label
            htmlFor="register-email"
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
              id="register-email"
              type="email"
              autoComplete="email"
              disabled={isSubmitting}
              placeholder="Enter your email"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'register-email-error' : undefined}
              className="dm-auth-input h-11 rounded-xl border pr-4 pl-11 text-base sm:h-12 md:text-base"
              {...register('email')}
            />
          </div>
          {errors.email ? (
            <p
              id="register-email-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.email.message}
            </p>
          ) : null}
        </div>

        {/* Password Field + Strength Indicator */}
        <div className="space-y-1">
          <label
            htmlFor="register-password"
            className="block text-sm font-medium text-slate-100"
          >
            Password
          </label>
          <PasswordInput
            id="register-password"
            autoComplete="new-password"
            disabled={isSubmitting}
            placeholder="Create a password"
            aria-invalid={Boolean(errors.password)}
            aria-describedby={
              [
                errors.password ? 'register-password-error' : null,
                passwordValue ? 'register-password-strength' : null,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            className="h-11 sm:h-12"
            {...register('password')}
          />
          <PasswordStrength id="register-password-strength" password={passwordValue} />
          {errors.password ? (
            <p
              id="register-password-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.password.message}
            </p>
          ) : null}
        </div>

        {/* Confirm Password Field */}
        <div className="space-y-1">
          <label
            htmlFor="register-confirm-password"
            className="block text-sm font-medium text-slate-100"
          >
            Confirm password
          </label>
          <PasswordInput
            id="register-confirm-password"
            autoComplete="new-password"
            disabled={isSubmitting}
            placeholder="Re-enter your password"
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={
              errors.confirmPassword ? 'register-confirm-password-error' : undefined
            }
            className="h-11 sm:h-12"
            {...register('confirmPassword')}
          />
          {errors.confirmPassword ? (
            <p
              id="register-confirm-password-error"
              role="alert"
              className="text-xs font-medium text-red-300"
            >
              {errors.confirmPassword.message}
            </p>
          ) : null}
        </div>

        {/* Primary Submit Button */}
        <div className="pt-1.5">
          <Button
            type="submit"
            disabled={isSubmitting}
            className="dm-auth-btn group h-11 w-full rounded-xl border-0 text-[15px] font-semibold sm:h-12 sm:text-base focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Creating account...</span>
              </>
            ) : (
              <>
                <span>Create account</span>
                <ArrowRight
                  className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Footer Navigation */}
      <footer className="mt-4 text-center text-sm text-slate-300/90 sm:mt-5">
        <span>Already have an account? </span>
        <Link
          to="/login"
          className="rounded-sm font-semibold text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          Sign in
        </Link>
      </footer>
    </AuthCard>
  )
}

export default Register

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Shield,
  Unlink,
} from 'lucide-react'
import { toast } from 'sonner'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { ChangePasswordForm } from '@/components/settings/ChangePasswordForm'
import { CreatePasswordCard } from '@/components/settings/CreatePasswordCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import {
  disconnectGoogle,
  getCurrentUser,
  startGoogleConnect,
} from '@/services/auth.service'
import { getOAuthErrorMessage } from '@/utils/authError'

const GoogleMark = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62Z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      fill="#EA4335"
    />
  </svg>
)

const hasCapabilities = (user) =>
  Boolean(
    user &&
      typeof user.hasPassword === 'boolean' &&
      typeof user.googleConnected === 'boolean'
  )

export const SecuritySettings = () => {
  const { user, setUser } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [isLoading, setIsLoading] = useState(() => !hasCapabilities(user))
  const [loadError, setLoadError] = useState('')
  const [reauthVerified, setReauthVerified] = useState(
    () => searchParams.get('reauth') === 'create_password'
  )

  const [activeAction, setActiveAction] = useState(null) // 'connect' | 'disconnect' | null
  const [confirmPassword, setConfirmPassword] = useState('')
  const [actionError, setActionError] = useState('')
  const [isSubmittingAction, setIsSubmittingAction] = useState(false)

  const refreshCapabilities = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const result = await getCurrentUser()
      setUser(result.user)
    } catch (error) {
      setLoadError(
        error?.message || 'Unable to load your security settings. Please retry.'
      )
    } finally {
      setIsLoading(false)
    }
  }, [setUser])

  useEffect(() => {
    if (!hasCapabilities(user)) {
      refreshCapabilities()
    }
  }, [refreshCapabilities, user])

  // Handle OAuth callback query parameters once and remove them from the URL
  useEffect(() => {
    const reauthParam = searchParams.get('reauth')
    const googleStatus = searchParams.get('googleStatus')
    const googleError = searchParams.get('googleError')

    if (!reauthParam && !googleStatus && !googleError) {
      return
    }

    if (reauthParam === 'create_password') {
      setReauthVerified(true)
      toast.dismiss()
      toast.success('Google identity verified. You can now create your password.')
    }

    if (googleStatus === 'connected') {
      toast.dismiss()
      toast.success('Google account connected successfully.')
      refreshCapabilities()
    }

    if (googleError) {
      const message = getOAuthErrorMessage(googleError)
      toast.dismiss()
      toast.error('Google action failed', { description: message })
    }

    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('reauth')
        next.delete('googleStatus')
        next.delete('googleError')
        return next
      },
      { replace: true }
    )
  }, [searchParams, setSearchParams, refreshCapabilities])

  const closeActionPanel = () => {
    setActiveAction(null)
    setConfirmPassword('')
    setActionError('')
  }

  const handleGoogleActionSubmit = async (event) => {
    event.preventDefault()
    if (isSubmittingAction) return

    if (!confirmPassword) {
      setActionError('Enter your current password to continue.')
      return
    }

    setIsSubmittingAction(true)
    setActionError('')

    try {
      if (activeAction === 'connect') {
        const { authorizationUrl } = await startGoogleConnect({
          currentPassword: confirmPassword,
        })
        window.location.assign(authorizationUrl)
        return
      }

      if (activeAction === 'disconnect') {
        const result = await disconnectGoogle({ currentPassword: confirmPassword })
        setUser(result.user)
        closeActionPanel()
        toast.dismiss()
        toast.success('Google account disconnected.')
      }
    } catch (error) {
      setActionError(
        error?.message || 'Unable to complete this request. Please try again.'
      )
    } finally {
      setIsSubmittingAction(false)
    }
  }

  if (isLoading && !hasCapabilities(user)) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="animate-pulse space-y-5"
      >
        <div className="h-44 rounded-2xl border border-border bg-card p-6" />
        <div className="h-64 rounded-2xl border border-border bg-card p-6" />
        <span className="sr-only">Loading security settings…</span>
      </div>
    )
  }

  const hasPassword = Boolean(user?.hasPassword)
  const googleConnected = Boolean(user?.googleConnected)
  const canConnectGoogle = Boolean(user?.canConnectGoogle ?? !googleConnected)
  const canDisconnectGoogle = Boolean(
    user?.canDisconnectGoogle ?? (googleConnected && hasPassword)
  )

  return (
    <div className="min-w-0 space-y-5">
      {/* Sign-in Methods Overview Card */}
      <article className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <header className="flex items-start gap-3 border-b border-border bg-gradient-to-r from-accent via-card to-card px-4 py-4 sm:px-6 sm:py-5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-card text-primary shadow-xs">
            <Shield className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground sm:text-lg">
              Sign-in methods
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Manage how you sign in to your DeployMind account.
            </p>
          </div>
        </header>

        <div className="space-y-3 p-4 sm:p-6">
          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3"
            >
              <AlertCircle
                className="size-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <p className="min-w-0 flex-1 text-sm text-destructive">{loadError}</p>
              <Button
                type="button"
                variant="outline"
                onClick={refreshCapabilities}
                className="min-h-10 shrink-0 gap-2"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Retry
              </Button>
            </div>
          ) : null}

          {/* Email & Password Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary/40 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground">
                <KeyRound className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  Email &amp; Password
                </p>
                <p className="text-xs text-muted-foreground">
                  {hasPassword
                    ? 'Sign in using your email address and password.'
                    : 'No local password is configured for this account.'}
                </p>
              </div>
            </div>
            <Badge
              variant="secondary"
              className={
                hasPassword
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border border-border bg-secondary text-muted-foreground'
              }
            >
              {hasPassword ? 'Active' : 'Not configured'}
            </Badge>
          </div>

          {/* Google Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary/40 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary">
                <GoogleMark className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Google</p>
                <p className="text-xs text-muted-foreground">
                  {googleConnected
                    ? 'Connected to your DeployMind account.'
                    : 'Link your Google account for faster sign-in.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={
                  googleConnected
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border border-border bg-secondary text-muted-foreground'
                }
              >
                {googleConnected ? 'Connected' : 'Not connected'}
              </Badge>

              {canConnectGoogle ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveAction('connect')
                    setConfirmPassword('')
                    setActionError('')
                  }}
                  className="min-h-9 gap-1.5"
                >
                  <Link2 className="size-3.5" aria-hidden="true" />
                  Connect Google
                </Button>
              ) : null}

              {canDisconnectGoogle ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveAction('disconnect')
                    setConfirmPassword('')
                    setActionError('')
                  }}
                  className="min-h-9 gap-1.5 text-destructive hover:text-destructive"
                >
                  <Unlink className="size-3.5" aria-hidden="true" />
                  Disconnect Google
                </Button>
              ) : null}

              {googleConnected && !hasPassword ? (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="min-h-9 gap-1.5"
                >
                  <a
                    href="https://myaccount.google.com/security"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage Google Account
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </Button>
              ) : null}
            </div>
          </div>

          {/* Inline Password Confirmation for Connect / Disconnect Google */}
          {activeAction ? (
            <form
              onSubmit={handleGoogleActionSubmit}
              className="space-y-3 rounded-xl border border-primary/25 bg-accent/50 p-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {activeAction === 'connect'
                    ? 'Confirm password to connect Google'
                    : 'Confirm password to disconnect Google'}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {activeAction === 'connect'
                    ? 'Enter your current password to confirm linking a Google account to this profile.'
                    : 'Enter your current password to disconnect Google. You will continue signing in with your email and password.'}
                </p>
              </div>

              {actionError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {actionError}
                </p>
              ) : null}

              <PasswordInput
                id="google-action-current-password"
                appearance="light"
                autoComplete="current-password"
                disabled={isSubmittingAction}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Enter your current password"
              />

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmittingAction}
                  onClick={closeActionPanel}
                  className="min-h-10"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={activeAction === 'disconnect' ? 'destructive' : 'default'}
                  disabled={isSubmittingAction}
                  className="min-h-10 gap-2"
                >
                  {isSubmittingAction ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>Please wait…</span>
                    </>
                  ) : activeAction === 'connect' ? (
                    'Continue to Google'
                  ) : (
                    'Disconnect Google'
                  )}
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      </article>

      {/* Password Management Section: Change Password vs Create Password */}
      {hasPassword ? (
        <ChangePasswordForm />
      ) : (
        <CreatePasswordCard
          reauthVerified={reauthVerified}
          onResetReauth={() => setReauthVerified(false)}
        />
      )}
    </div>
  )
}

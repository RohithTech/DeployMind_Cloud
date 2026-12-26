import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, CalendarDays, Pencil, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ProfileAvatar } from '@/components/settings/ProfileAvatar'
import { ProfileEditForm } from '@/components/settings/ProfileEditForm'
import { useAuth } from '@/hooks/useAuth'
import { getCurrentUser } from '@/services/auth.service'

const hasCompleteProfile = (user) =>
  Boolean(
    user?.status &&
      Object.prototype.hasOwnProperty.call(user, 'createdAt')
  )

const formatAccountDate = (value) => {
  if (typeof value !== 'string' || !value) return 'Not available'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not available'
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date)
}

const ProfileSkeleton = () => (
  <div
    role="status"
    aria-live="polite"
    aria-label="Loading profile"
    className="animate-pulse rounded-2xl border border-border bg-card p-5 sm:p-6"
  >
    <div className="flex items-center gap-4">
      <div className="size-16 rounded-2xl bg-secondary" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-5 w-40 max-w-full rounded bg-secondary" />
        <div className="h-4 w-52 max-w-full rounded bg-secondary" />
      </div>
    </div>
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <div className="h-16 rounded-lg bg-secondary" />
      <div className="h-16 rounded-lg bg-secondary" />
    </div>
    <span className="sr-only">Loading your profile details…</span>
  </div>
)

export const ProfileSettings = () => {
  const { user, setUser } = useAuth()
  const editTriggerRef = useRef(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isLoading, setIsLoading] = useState(() => !hasCompleteProfile(user))
  const [loadError, setLoadError] = useState('')
  const profileIsComplete = hasCompleteProfile(user)

  const loadProfile = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const result = await getCurrentUser()
      setUser(result.user)
    } catch (error) {
      setLoadError(
        error?.message || 'Unable to load your profile. Check your connection and retry.'
      )
    } finally {
      setIsLoading(false)
    }
  }, [setUser])

  useEffect(() => {
    if (!profileIsComplete) {
      loadProfile()
    }
  }, [loadProfile, profileIsComplete])

  if (isLoading && !user) {
    return <ProfileSkeleton />
  }

  const name = user?.name || ''
  const role = user?.role
    ? `${user.role.charAt(0).toUpperCase()}${user.role.slice(1)}`
    : 'Not available'
  const status = user?.status
    ? `${user.status.charAt(0).toUpperCase()}${user.status.slice(1)}`
    : 'Not available'
  const closeEditor = () => {
    setIsEditing(false)
    window.requestAnimationFrame(() => editTriggerRef.current?.focus())
  }

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <header className="flex flex-wrap items-center gap-4 border-b border-border bg-gradient-to-r from-accent via-card to-card px-4 py-5 sm:px-6 sm:py-6">
        <ProfileAvatar name={name} avatarUrl={user?.avatarUrl} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-lg font-semibold tracking-tight text-foreground sm:text-xl">
            {name || 'Your profile'}
          </h2>
          <p className="mt-1 break-all text-sm text-muted-foreground">
            {user?.email || 'Email unavailable'}
          </p>
        </div>
        <Badge
          variant="secondary"
          className="shrink-0 border border-primary/25 bg-accent text-accent-foreground"
        >
          {role}
        </Badge>
      </header>

      <div className="min-w-0 p-4 sm:p-6">
        {loadError ? (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3"
          >
            <AlertCircle
              className="size-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <p className="min-w-0 flex-1 text-sm text-destructive">{loadError}</p>
            <Button
              type="button"
              variant="outline"
              disabled={isLoading}
              onClick={loadProfile}
              className="min-h-10 shrink-0 gap-2"
            >
              <RefreshCw
                className={`size-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Retry
            </Button>
          </div>
        ) : null}

        {isLoading ? (
          <p role="status" aria-live="polite" className="mb-4 text-xs text-muted-foreground">
            Refreshing account details…
          </p>
        ) : null}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-foreground">
              {isEditing ? 'Edit profile' : 'Profile details'}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {isEditing
                ? 'Update the name shown across your account.'
                : 'Your account information and access level.'}
            </p>
          </div>
          {!isEditing ? (
            <Button
              type="button"
              ref={editTriggerRef}
              variant="outline"
              disabled={isLoading || !user}
              onClick={() => setIsEditing(true)}
              className="min-h-11 gap-2"
            >
              <Pencil className="size-4" aria-hidden="true" />
              Edit Profile
            </Button>
          ) : null}
        </div>

        {isEditing && user ? (
          <ProfileEditForm
            user={user}
            onCancel={closeEditor}
            onProfileSaved={() => {
              setLoadError('')
              closeEditor()
            }}
          />
        ) : (
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Full name
              </dt>
              <dd className="mt-1 break-words text-sm font-medium text-foreground">
                {name || 'Not available'}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Email address
              </dt>
              <dd className="mt-1 break-all text-sm font-medium text-foreground">
                {user?.email || 'Not available'}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3.5">
              <dt className="text-xs font-medium text-muted-foreground">Role</dt>
              <dd className="mt-1 text-sm font-medium text-foreground">{role}</dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3.5">
              <dt className="text-xs font-medium text-muted-foreground">
                Account status
              </dt>
              <dd className="mt-1 text-sm font-medium text-foreground">{status}</dd>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-secondary/40 p-3.5 sm:col-span-2">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <CalendarDays className="size-3.5" aria-hidden="true" />
                Account created
              </dt>
              <dd className="mt-1 text-sm font-medium text-foreground">
                {formatAccountDate(user?.createdAt)}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </article>
  )
}

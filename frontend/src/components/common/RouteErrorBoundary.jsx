import { useNavigate, useRouteError } from 'react-router-dom'
import { AlertTriangle, LayoutDashboard, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'

const sanitizeDevMessage = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, '[TOKEN]')
    .replace(/\b(?:gh[pousr]_|github_pat_|rnd_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .slice(0, 400)
}

const getDevErrorSummary = (error) => {
  if (!error) return null
  if (typeof error === 'string') return sanitizeDevMessage(error)
  if (error instanceof Error) {
    return sanitizeDevMessage(`${error.name}: ${error.message}`)
  }
  if (typeof error === 'object') {
    const status = error.status ? `Status ${error.status}` : ''
    const statusText = typeof error.statusText === 'string' ? error.statusText : ''
    const msg = typeof error.message === 'string' ? error.message : ''
    return sanitizeDevMessage([status, statusText, msg].filter(Boolean).join(' — '))
  }
  return null
}

/**
 * Reusable React Router errorElement styled with DeployMind's classic SaaS theme.
 * Never exposes stack traces or sensitive values in production.
 * Preserves authentication guards when navigating back to the application.
 */
export const RouteErrorBoundary = () => {
  const error = useRouteError()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  const isDev = Boolean(import.meta.env.DEV)
  const devSummary = isDev ? getDevErrorSummary(error) : null

  const handleReload = () => {
    window.location.reload()
  }

  const handleGoToDashboard = () => {
    navigate(isAuthenticated ? '/dashboard' : '/login', { replace: true })
  }

  return (
    <main className="flex min-h-[70dvh] w-full items-center justify-center bg-background px-4 py-12">
      <section
        role="alert"
        aria-labelledby="route-error-heading"
        className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8"
      >
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-50 text-destructive ring-1 ring-red-200">
          <AlertTriangle className="size-6" aria-hidden="true" />
        </div>

        <h1
          id="route-error-heading"
          className="mt-4 text-xl font-semibold tracking-tight text-foreground"
        >
          Something went wrong
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          We couldn&apos;t load this page. Please try again.
        </p>

        {isDev && devSummary ? (
          <details className="mt-4 rounded-lg border border-border bg-background/70 p-3 text-left text-xs">
            <summary className="cursor-pointer font-medium text-muted-foreground">
              Developer diagnostic (dev mode only)
            </summary>
            <p className="mt-2 break-words font-mono text-[11px] text-foreground">
              {devSummary}
            </p>
          </details>
        ) : null}

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-center">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={handleReload}
            className="h-10 gap-1.5 px-4"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            <span>Reload Page</span>
          </Button>

          <Button
            type="button"
            size="lg"
            onClick={handleGoToDashboard}
            className="h-10 gap-1.5 bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
          >
            <LayoutDashboard className="size-4" aria-hidden="true" />
            <span>Go to Dashboard</span>
          </Button>
        </div>
      </section>
    </main>
  )
}

import { MonitorOff, ShieldCheck } from 'lucide-react'
import { useOutletContext } from 'react-router-dom'
import { Button } from '@/components/ui/button'

export const SessionSettings = () => {
  const outletContext = useOutletContext() || {}
  const { isLoggingOut, onLogout, onRequestLogoutAll } = outletContext

  return (
    <div className="min-w-0 space-y-4">
      <header>
        <h2 className="text-base font-semibold text-foreground sm:text-lg">
          Manage your sessions
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Control where you&apos;re signed in to DeployMind.
        </p>
      </header>

      <article className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
            <ShieldCheck className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="font-semibold text-foreground">Current session</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Sign out of DeployMind on this browser.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isLoggingOut || !onLogout}
          onClick={onLogout}
          className="min-h-11 w-full shrink-0 sm:w-auto sm:min-w-28"
        >
          Sign out
        </Button>
      </article>

      <article className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
            <MonitorOff className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="font-semibold text-foreground">All sessions</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Sign out of DeployMind on all your devices, including this one.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="destructive"
          disabled={isLoggingOut || !onRequestLogoutAll}
          onClick={onRequestLogoutAll}
          className="min-h-11 w-full shrink-0 sm:w-auto sm:min-w-48"
        >
          Sign out of all devices
        </Button>
      </article>
    </div>
  )
}

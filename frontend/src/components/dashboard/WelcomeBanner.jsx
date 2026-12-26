import { Link } from 'react-router-dom'
import { Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'

const getFirstName = (fullName) => {
  if (typeof fullName !== 'string') return ''
  const trimmed = fullName.trim()
  if (!trimmed) return ''
  return trimmed.split(/\s+/)[0]
}

export const WelcomeBanner = ({
  onRefresh,
  isRefreshing = false,
}) => {
  const { user } = useAuth()
  const firstName = getFirstName(user?.name)
  const heading = firstName ? `Welcome back, ${firstName}` : 'Dashboard'

  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {heading}
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Manage your projects, background operations, and cloud deployments.
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {typeof onRefresh === 'function' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={onRefresh}
            className="h-9 gap-1.5"
          >
            <RefreshCw
              className={`size-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        ) : null}

        <Button
          size="sm"
          asChild
          className="h-9 gap-1.5 bg-primary text-primary-foreground hover:bg-primary-hover"
        >
          <Link to="/projects/new">
            <Plus className="size-4" aria-hidden="true" />
            <span>New Project</span>
          </Link>
        </Button>
      </div>
    </header>
  )
}

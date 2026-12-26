import { Link } from 'react-router-dom'
import { Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export const ProjectsHeader = ({ onRefresh, isRefreshing = false }) => {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Projects
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Manage repositories, versions, and cloud deployments.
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
          className="h-9 gap-1.5 bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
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

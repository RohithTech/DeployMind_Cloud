import { Link } from 'react-router-dom'
import {
  AlertCircle,
  FolderKanban,
  Plus,
  RefreshCw,
  SearchX,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'

export const ProjectsEmptyState = ({
  variant = 'empty',
  errorMessage,
  onClearFilters,
  onRetry,
}) => {
  if (variant === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-12 text-center"
      >
        <div className="flex size-11 items-center justify-center rounded-full bg-red-100 text-destructive">
          <AlertCircle className="size-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-foreground">
          Unable to load projects.
        </h3>
        <p className="mt-1 max-w-md break-words text-xs leading-relaxed text-muted-foreground">
          {errorMessage || 'Please check your connection and try again.'}
        </p>
        {onRetry ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="mt-4 gap-1.5"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        ) : null}
      </div>
    )
  }

  if (variant === 'filtered') {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-4 py-12 text-center">
        <div className="flex size-11 items-center justify-center rounded-full bg-secondary text-muted-foreground">
          <SearchX className="size-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-foreground">
          No matching projects found.
        </h3>
        <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
          Try adjusting your search query, framework filter, or project status
          filter.
        </p>
        {onClearFilters ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClearFilters}
            className="mt-4 gap-1.5"
          >
            <X className="size-3.5" aria-hidden="true" />
            <span>Clear filters</span>
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-4 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-accent text-primary">
        <FolderKanban className="size-6" aria-hidden="true" />
      </div>
      <h3 className="mt-3.5 text-sm font-semibold text-foreground">
        No projects yet
      </h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
        Upload your first project ZIP to get started.
      </p>
      <Button
        size="lg"
        asChild
        className="mt-5 h-10 gap-1.5 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
      >
        <Link to="/projects/new">
          <Plus className="size-4" aria-hidden="true" />
          <span>Upload Your First Project</span>
        </Link>
      </Button>
    </div>
  )
}

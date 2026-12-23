import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'

export const ProjectsHeader = () => {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[26px]">
          Projects
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your projects and publish your websites.
        </p>
      </div>

      <div className="shrink-0">
        <Button
          size="lg"
          asChild
          className="h-10 gap-1.5 bg-primary px-4 text-primary-foreground hover:bg-primary-hover"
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

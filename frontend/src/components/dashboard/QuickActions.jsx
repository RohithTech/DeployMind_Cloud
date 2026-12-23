import { Link } from 'react-router-dom'
import { FolderKanban, Rocket } from 'lucide-react'
import { Button } from '@/components/ui/button'

export const QuickActions = () => {
  return (
    <section
      aria-labelledby="quick-actions-heading"
      className="flex h-full min-w-0 flex-col rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div>
        <h3
          id="quick-actions-heading"
          className="text-base font-semibold text-foreground"
        >
          Quick actions
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Start a deployment or jump straight to your projects.
        </p>
      </div>

      <div className="mt-5 flex flex-1 flex-col justify-center gap-3">
        <Button
          size="lg"
          asChild
          className="h-10 w-full justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary-hover"
        >
          <Link to="/projects/new">
            <Rocket className="size-4" aria-hidden="true" />
            <span>New Project</span>
          </Link>
        </Button>

        <Button
          variant="outline"
          size="lg"
          asChild
          className="h-10 w-full justify-center gap-2 border-border text-foreground hover:bg-secondary"
        >
          <Link to="/projects">
            <FolderKanban className="size-4 text-primary" aria-hidden="true" />
            <span>View All Projects</span>
          </Link>
        </Button>
      </div>
    </section>
  )
}

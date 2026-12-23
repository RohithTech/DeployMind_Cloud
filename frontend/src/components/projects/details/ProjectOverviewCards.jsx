import {
  CalendarDays,
  Clock,
  Code2,
  Eye,
  Layers,
  Lock,
  Package,
  Terminal,
} from 'lucide-react'
import {
  formatExactDateTime,
  formatRelativeDate,
} from '@/utils/projectFormat'

const formatProjectType = (type) => {
  if (!type) return null
  switch (String(type).toLowerCase()) {
    case 'static':
      return 'Static website'
    case 'ssr':
      return 'Server-rendered (SSR)'
    case 'backend':
      return 'Backend API'
    case 'fullstack':
      return 'Full-stack app'
    default:
      return String(type).charAt(0).toUpperCase() + String(type).slice(1)
  }
}

const formatVisibility = (visibility) => {
  if (visibility === 'public') return 'Public'
  if (visibility === 'private') return 'Private'
  return null
}

const OverviewItem = ({ icon: Icon, label, value, title }) => (
  <div className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border/70 bg-background/50 p-3">
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/70 text-primary"
    >
      <Icon className="size-4" />
    </span>
    <div className="min-w-0 flex-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd
        title={title || undefined}
        className="mt-0.5 break-words text-sm font-medium text-foreground"
      >
        {value || <span className="font-normal text-muted-foreground">Not set</span>}
      </dd>
    </div>
  </div>
)

export const ProjectOverviewCards = ({ project }) => {
  const createdExact = formatExactDateTime(project?.createdAt)
  const updatedExact = formatExactDateTime(project?.updatedAt)
  const updatedRelative = formatRelativeDate(project?.updatedAt)

  const visibility = formatVisibility(project?.visibility)
  const VisibilityIcon = project?.visibility === 'public' ? Eye : Lock

  return (
    <section
      aria-labelledby="project-overview-heading"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5"
    >
      <div className="mb-3.5">
        <h2
          id="project-overview-heading"
          className="text-base font-semibold text-foreground"
        >
          Overview
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Key details detected for this project.
        </p>
      </div>

      <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <OverviewItem
          icon={Layers}
          label="Detected technology"
          value={project?.detectedFramework}
        />
        <OverviewItem
          icon={Code2}
          label="Programming language"
          value={project?.language}
        />
        <OverviewItem
          icon={Terminal}
          label="Project type"
          value={formatProjectType(project?.projectType)}
        />
        <OverviewItem
          icon={Package}
          label="Package manager"
          value={project?.buildConfig?.packageManager}
        />
        <OverviewItem
          icon={VisibilityIcon}
          label="Repository visibility"
          value={visibility}
        />
        <OverviewItem
          icon={CalendarDays}
          label="Created"
          value={createdExact}
        />
        <div className="sm:col-span-2">
          <OverviewItem
            icon={Clock}
            label="Last updated"
            value={updatedExact ? `${updatedRelative} (${updatedExact})` : null}
            title={updatedExact || undefined}
          />
        </div>
      </dl>
    </section>
  )
}

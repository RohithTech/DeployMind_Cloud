import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  CircleCheck,
  ExternalLink,
  FolderKanban,
  GitBranch,
  LayoutDashboard,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { getSafeHttpUrl } from '@/utils/projectFormat'

export const ProjectCreatedSuccess = ({
  project,
  configSaveError = null,
  isRetryingConfig = false,
  onRetryConfigSave,
  onContinueToDeploy,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const deployHintId = useId()
  const [techDetailsOpen, setTechDetailsOpen] = useState(false)
  const safeRepoUrl = getSafeHttpUrl(project?.repositoryUrl)
  const isDeployConnected = typeof onContinueToDeploy === 'function'
  const shortSha = project?.commitSha ? project.commitSha.slice(0, 7) : null

  const summaryItems = [
    { label: 'Project name', value: project?.projectName || '—' },
    { label: 'Technology', value: project?.detectedFramework || '—' },
    {
      label: 'Repository visibility',
      value: project?.visibility
        ? project.visibility.charAt(0).toUpperCase() +
          project.visibility.slice(1)
        : '—',
    },
  ]

  const technicalItems = [
    { label: 'MongoDB project ID', value: project?.projectId || '—', mono: true },
    { label: 'Commit SHA', value: shortSha || '—', mono: true },
    {
      label: 'Repository ID',
      value:
        project?.repositoryId !== null && project?.repositoryId !== undefined
          ? String(project.repositoryId)
          : '—',
      mono: true,
    },
    { label: 'Branch', value: project?.defaultBranch || 'main', mono: true },
  ]

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="space-y-5"
    >
      {/* Success card */}
      <section
        aria-labelledby="project-created-heading"
        className="rounded-xl border border-emerald-200/80 bg-card p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7"
      >
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-success ring-1 ring-emerald-200/80">
            <CircleCheck className="size-6" aria-hidden="true" />
          </div>

          <div className="min-w-0 flex-1">
            <h3
              id="project-created-heading"
              className="text-lg font-semibold text-foreground"
            >
              Your project is ready!
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Your project has been saved. Choose a hosting platform to publish
              your website.{' '}
              <span className="font-medium text-foreground">
                Your website is not live yet.
              </span>
            </p>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-1 gap-4 rounded-xl border border-border/70 bg-background/60 p-4 sm:grid-cols-3">
          {summaryItems.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {item.label}
              </dt>
              <dd
                className="mt-0.5 break-words text-sm font-medium text-foreground"
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>

        {safeRepoUrl ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <GitBranch className="size-3.5 text-primary" aria-hidden="true" />
            <span>GitHub repository:</span>
            <a
              href={safeRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-full items-center gap-1 break-all font-medium text-primary hover:underline"
            >
              <span className="break-all">{safeRepoUrl}</span>
              <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
            </a>
          </div>
        ) : null}

        {/* Expandable technical details */}
        <div className="mt-5 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setTechDetailsOpen((prev) => !prev)}
            aria-expanded={techDetailsOpen}
            aria-controls="created-project-tech-details"
            className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>Technical details</span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 transition-transform duration-150',
                techDetailsOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {techDetailsOpen ? (
            <dl
              id="created-project-tech-details"
              className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-background/60 p-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              {technicalItems.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd
                    className={
                      item.mono
                        ? 'mt-0.5 break-all font-mono text-xs text-foreground'
                        : 'mt-0.5 break-words text-xs font-medium text-foreground'
                    }
                  >
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      </section>

      {/* Partial configuration save failure alert */}
      {configSaveError ? (
        <section
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/75 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
        >
          <div className="flex min-w-0 items-start gap-3">
            <AlertTriangle
              className="mt-0.5 size-5 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-amber-900">
                Project created, but custom settings were not saved
              </h4>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                {configSaveError} Retrying updates only your project settings —
                it will not recreate the repository or re-upload your ZIP file.
              </p>
            </div>
          </div>

          {onRetryConfigSave ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRetryingConfig}
              onClick={onRetryConfigSave}
              className="h-9 shrink-0 gap-1.5 border-amber-300 bg-card text-amber-900 hover:bg-amber-50 dark:text-amber-200 dark:hover:bg-amber-950/40"
            >
              {isRetryingConfig ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden="true" />
              )}
              <span>Retry Configuration Save</span>
            </Button>
          ) : null}
        </section>
      ) : null}

      {/* Actions */}
      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            size="lg"
            asChild
            className="h-10 gap-1.5"
          >
            <Link to="/dashboard">
              <LayoutDashboard className="size-4" aria-hidden="true" />
              <span>Dashboard</span>
            </Link>
          </Button>

          <Button
            variant="outline"
            size="lg"
            asChild
            className="h-10 gap-1.5"
          >
            <Link
              to={
                project?.projectId
                  ? `/projects/${encodeURIComponent(project.projectId)}`
                  : '/projects'
              }
            >
              <FolderKanban className="size-4 text-primary" aria-hidden="true" />
              <span>View Project</span>
            </Link>
          </Button>

          {safeRepoUrl ? (
            <Button
              variant="outline"
              size="lg"
              asChild
              className="h-10 gap-1.5"
            >
              <a href={safeRepoUrl} target="_blank" rel="noopener noreferrer">
                <GitBranch className="size-4" aria-hidden="true" />
                <span>GitHub</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </Button>
          ) : null}
        </div>

        <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
          {isDeployConnected ? (
            <Button
              type="button"
              size="lg"
              onClick={onContinueToDeploy}
              className="h-10 gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
            >
              <span>Continue to Publishing</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          ) : (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    aria-describedby={deployHintId}
                    className="inline-flex w-full rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-auto"
                  >
                    <Button
                      type="button"
                      disabled
                      size="lg"
                      className="h-10 w-full gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary-hover sm:w-auto"
                    >
                      <span>Continue to Publishing</span>
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" align="end">
                  {configSaveError
                    ? 'Save custom settings before continuing to publishing.'
                    : 'Publishing is unavailable until project creation completes.'}
                </TooltipContent>
              </Tooltip>
              <p
                id={deployHintId}
                className="text-center text-xs text-muted-foreground sm:text-right"
              >
                {configSaveError
                  ? 'Retry configuration save above before continuing.'
                  : 'Complete project setup to continue to publishing.'}
              </p>
            </>
          )}
        </div>
      </div>
    </motion.div>
  )
}

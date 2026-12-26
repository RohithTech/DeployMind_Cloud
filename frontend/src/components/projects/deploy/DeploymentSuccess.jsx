import { useState } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { motion, useReducedMotion } from 'motion/react'
import {
  Check,
  ChevronDown,
  CircleCheck,
  Copy,
  ExternalLink,
  FolderKanban,
  LayoutDashboard,
  Share2,
} from 'lucide-react'
import { DeploymentLogs } from '@/components/projects/deploy/DeploymentLogs'
import { DeploymentStatusBadge } from '@/components/projects/deploy/DeploymentStatusBadge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

const formatDuration = (durationMs, timings) => {
  const ms =
    typeof timings?.totalDurationMs === 'number' && timings.totalDurationMs > 0
      ? timings.totalDurationMs
      : typeof durationMs === 'number' && durationMs > 0
        ? durationMs
        : null
  if (ms === null) return null
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

export const DeploymentSuccess = ({
  project,
  deployment,
  logsState = null,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const [copyState, setCopyState] = useState('idle') // 'idle' | 'copied' | 'error'
  const [detailsOpen, setDetailsOpen] = useState(false)

  const safeLiveUrl = getSafeHttpUrl(deployment?.liveUrl)
  const hasLiveUrl = Boolean(safeLiveUrl)
  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === deployment?.provider
  )
  const durationLabel = formatDuration(
    deployment?.durationMs,
    deployment?.timings
  )
  const shortSha = deployment?.commitSha
    ? String(deployment.commitSha).slice(0, 7)
    : project?.github?.lastCommitSha
      ? String(project.github.lastCommitSha).slice(0, 7)
      : null
  const projectName = project?.name || 'Your website'

  const handleCopyUrl = async () => {
    if (!safeLiveUrl || !navigator?.clipboard?.writeText) {
      setCopyState('error')
      window.setTimeout(() => setCopyState('idle'), 2200)
      return
    }
    try {
      await navigator.clipboard.writeText(safeLiveUrl)
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 2000)
    } catch {
      setCopyState('error')
      window.setTimeout(() => setCopyState('idle'), 2200)
    }
  }

  const handleShareWebsite = async () => {
    if (!safeLiveUrl) return
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: projectName,
          text: `Check out ${projectName} deployed with DeployMind.`,
          url: safeLiveUrl,
        })
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }
    handleCopyUrl()
  }

  const summaryItems = [
    { label: 'Provider', value: providerMeta?.name || deployment?.provider || '—' },
    { label: 'Framework', value: project?.detectedFramework || '—' },
    ...(deployment?.versionNumber
      ? [{ label: 'Version', value: `v${deployment.versionNumber}` }]
      : []),
    ...(durationLabel ? [{ label: 'Duration', value: durationLabel }] : []),
  ]

  const technicalItems = [
    {
      label: 'Deployment ID',
      value: deployment?.deploymentId || '—',
      mono: true,
    },
    { label: 'Commit SHA', value: shortSha || '—', mono: true },
    {
      label: 'Completed at',
      value: deployment?.completedAt
        ? format(new Date(deployment.completedAt), 'MMM d, yyyy, h:mm a')
        : '—',
    },
    {
      label: 'Provider service',
      value: deployment?.providerServiceId || '—',
      mono: true,
    },
  ]

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }
      }
      className="space-y-5"
    >
      <section
        aria-labelledby="deploy-success-heading"
        className="rounded-xl border border-emerald-200/80 bg-card p-5 shadow-sm dark:border-emerald-900/60 sm:p-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <motion.div
              initial={prefersReducedMotion ? false : { scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.35, ease: [0.22, 1, 0.36, 1] }
              }
              className="flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-success ring-1 ring-emerald-200/80 dark:bg-emerald-950/60 dark:ring-emerald-900"
            >
              <CircleCheck className="size-6" aria-hidden="true" />
            </motion.div>

            <div className="min-w-0">
              <h3
                id="deploy-success-heading"
                className="text-xl font-semibold tracking-tight text-foreground"
              >
                {hasLiveUrl ? 'Your website is live!' : 'Deployment completed'}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasLiveUrl
                  ? `${projectName} has been deployed and confirmed live by the provider.`
                  : 'The deployment finished, but the live URL was not returned by the provider.'}
              </p>
            </div>
          </div>

          <DeploymentStatusBadge status={deployment?.status} />
        </div>

        {/* Verified Live URL Card */}
        <div
          className={cn(
            'mt-6 rounded-xl border p-4 sm:p-5',
            hasLiveUrl
              ? 'border-emerald-200 bg-emerald-50/55 dark:border-emerald-900/60 dark:bg-emerald-950/30'
              : 'border-amber-200 bg-amber-50/55 dark:border-amber-900/60 dark:bg-amber-950/30'
          )}
        >
          {hasLiveUrl ? (
            <div className="space-y-3.5">
              <div className="min-w-0">
                <p className="text-xs font-medium text-emerald-900 dark:text-emerald-300">
                  Live website URL
                </p>
                <a
                  href={safeLiveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex max-w-full items-center gap-1.5 break-all text-sm font-semibold text-primary hover:underline sm:text-base"
                >
                  <span>{safeLiveUrl}</span>
                  <ExternalLink
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  asChild
                  className="h-10 gap-1.5 bg-primary px-4 text-primary-foreground hover:bg-primary-hover sm:h-9"
                >
                  <a
                    href={safeLiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Open Website</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyUrl}
                  className="h-10 gap-1.5 px-3.5 sm:h-9"
                >
                  {copyState === 'copied' ? (
                    <>
                      <Check
                        className="size-3.5 text-success"
                        aria-hidden="true"
                      />
                      <span>Copied!</span>
                    </>
                  ) : copyState === 'error' ? (
                    <>
                      <Copy
                        className="size-3.5 text-destructive"
                        aria-hidden="true"
                      />
                      <span>Copy failed</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Copy URL</span>
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleShareWebsite}
                  className="h-10 gap-1.5 px-3.5 sm:h-9"
                >
                  <Share2 className="size-3.5" aria-hidden="true" />
                  <span>Share</span>
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
              The hosting provider did not return a public website URL yet.
              Check your provider dashboard or refresh this page later.
            </p>
          )}
        </div>

        {/* Summary grid */}
        <dl className="mt-5 grid grid-cols-2 gap-4 rounded-xl border border-border/70 bg-background/60 p-4 sm:grid-cols-4">
          {summaryItems.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {item.label}
              </dt>
              <dd className="mt-0.5 break-words text-sm font-medium text-foreground">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Expandable technical details */}
        <div className="mt-5 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            aria-expanded={detailsOpen}
            aria-controls="deploy-success-details"
            className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>Deployment details</span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 transition-transform duration-150',
                detailsOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {detailsOpen ? (
            <dl
              id="deploy-success-details"
              className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-background/60 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4"
            >
              {technicalItems.map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-muted-foreground">{item.label}</dt>
                  <dd
                    className={
                      item.mono
                        ? 'mt-0.5 break-all font-mono text-foreground'
                        : 'mt-0.5 break-words font-medium text-foreground'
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

      {logsState ? (
        <DeploymentLogs
          logs={logsState.logs || []}
          lastSequence={logsState.lastSequence || 0}
          isFetching={logsState.isFetching}
          isLoading={logsState.isLoading}
          error={logsState.error}
          projectName={projectName}
          deployId={deployment?.deploymentId || null}
          defaultExpanded={false}
        />
      ) : null}

      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <Button variant="outline" size="lg" asChild className="h-10 gap-1.5">
          <Link to="/deployments">
            <LayoutDashboard className="size-4" aria-hidden="true" />
            <span>Deployment History</span>
          </Link>
        </Button>

        <Button
          size="lg"
          asChild
          className="h-10 gap-1.5 bg-primary px-5 text-primary-foreground hover:bg-primary-hover"
        >
          <Link to="/projects">
            <FolderKanban className="size-4" aria-hidden="true" />
            <span>View My Projects</span>
          </Link>
        </Button>
      </div>
    </motion.div>
  )
}

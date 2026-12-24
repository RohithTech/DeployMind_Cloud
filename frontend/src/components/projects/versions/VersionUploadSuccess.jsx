import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Rocket,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const shortenSha = (sha) =>
  typeof sha === 'string' && sha.trim() ? sha.trim().slice(0, 7) : '—'

export const VersionUploadSuccess = ({
  projectId,
  result,
  canDeploy = true,
  hasExistingHosting = false,
  onPublishUpdate,
  onViewHistory,
  onClose,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false)

  const versionNumber = result?.versionNumber
  const uploadedCount = result?.uploadedFilesCount
  const removedCount = result?.removedFilesCount
  const message = result?.version?.versionMessage || null
  const commitSha = result?.commitSha || null
  const previousCommitSha = result?.previousCommitSha || null
  const durationMs = result?.durationMs

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
        <div
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
        >
          <CheckCircle2 className="size-5" />
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-emerald-950">
              {Number.isInteger(versionNumber) && versionNumber > 0
                ? `Version ${versionNumber} saved successfully!`
                : 'New version saved successfully!'}
            </h3>
            {Number.isInteger(versionNumber) && versionNumber > 0 ? (
              <Badge
                variant="outline"
                className="h-5 rounded-full border-emerald-300 bg-white px-2 font-mono text-[11px] font-semibold text-emerald-800"
              >
                v{versionNumber}
              </Badge>
            ) : null}
          </div>

          <p className="text-xs leading-relaxed text-emerald-900/85">
            Your updated source files are saved in your repository history.
            {typeof uploadedCount === 'number' || typeof removedCount === 'number'
              ? ` ${uploadedCount ?? 0} file${uploadedCount === 1 ? '' : 's'} in snapshot${
                  typeof removedCount === 'number' && removedCount > 0
                    ? `, ${removedCount} removed`
                    : ''
                }.`
              : ''}
          </p>

          {message ? (
            <p className="pt-1 text-xs font-medium text-emerald-950">
              “{message}”
            </p>
          ) : null}
        </div>
      </div>

      {/* Expandable technical details */}
      <div className="rounded-lg border border-border bg-background/60">
        <button
          type="button"
          onClick={() => setDetailsOpen((prev) => !prev)}
          aria-expanded={detailsOpen}
          className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>Technical details</span>
          {detailsOpen ? (
            <ChevronUp className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {detailsOpen ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border px-3.5 py-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Commit</dt>
              <dd className="mt-0.5 font-mono text-foreground">
                {shortenSha(commitSha)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Previous commit</dt>
              <dd className="mt-0.5 font-mono text-foreground">
                {shortenSha(previousCommitSha)}
              </dd>
            </div>
            {typeof durationMs === 'number' ? (
              <div>
                <dt className="text-muted-foreground">Duration</dt>
                <dd className="mt-0.5 tabular-nums text-foreground">
                  {(durationMs / 1000).toFixed(1)}s
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="text-muted-foreground">Publishing</dt>
              <dd className="mt-0.5 text-foreground">
                Not triggered automatically
              </dd>
            </div>
          </dl>
        ) : null}
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onViewHistory?.()
            onClose?.()
          }}
          className="min-h-10 gap-1.5 bg-white sm:min-h-9"
        >
          <History className="size-4" aria-hidden="true" />
          <span>View Version History</span>
        </Button>

        {canDeploy && projectId ? (
          hasExistingHosting && typeof onPublishUpdate === 'function' ? (
            <Button
              type="button"
              onClick={() => {
                onClose?.()
                onPublishUpdate()
              }}
              className="min-h-10 gap-1.5 sm:min-h-9"
            >
              <Rocket className="size-4" aria-hidden="true" />
              <span>Publish Update</span>
            </Button>
          ) : (
            <Button asChild className="min-h-10 gap-1.5 sm:min-h-9">
              <Link
                to={`/projects/${encodeURIComponent(projectId)}/deploy`}
                onClick={() => onClose?.()}
              >
                <Rocket className="size-4" aria-hidden="true" />
                <span>Continue to Publishing</span>
              </Link>
            </Button>
          )
        ) : null}
      </div>
    </div>
  )
}

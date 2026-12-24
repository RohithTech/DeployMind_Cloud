import { useState } from 'react'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  GitCommitHorizontal,
  History,
  RefreshCw,
  RotateCcw,
  UploadCloud,
} from 'lucide-react'
import { RestoreVersionDialog } from '@/components/projects/versions/RestoreVersionDialog'
import { VersionDetailsDialog } from '@/components/projects/versions/VersionDetailsDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useProjectVersions } from '@/hooks/useProjectVersions'
import { formatExactDateTime, formatRelativeDate } from '@/utils/projectFormat'

const VERSION_PAGE_SIZE = 10

const SOURCE_LABELS = {
  initial_upload: 'Initial upload',
  updated_upload: 'Updated source',
  baseline: 'Existing project snapshot',
  rollback: 'Restored version',
}

const getSourceLabel = (source) =>
  (source && SOURCE_LABELS[source]) || 'Source snapshot'

const shortenSha = (sha) =>
  typeof sha === 'string' && sha.trim() ? sha.trim().slice(0, 7) : '—'

export const VersionHistory = ({
  project = null,
  projectId,
  latestVersionNumber = 0,
  repositoryUrl = null,
  canUploadVersion = false,
  canRestoreVersion = false,
  hasExistingHosting = false,
  canDeploy = false,
  onUploadVersion,
  onPublishUpdate,
  onVersionRestored,
}) => {
  const [page, setPage] = useState(1)
  const [selectedVersion, setSelectedVersion] = useState(null)
  const [restoreTargetVersion, setRestoreTargetVersion] = useState(null)

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useProjectVersions(projectId, { page, limit: VERSION_PAGE_SIZE })

  const versions = data?.versions || []
  const pagination = data?.pagination || {
    page,
    limit: VERSION_PAGE_SIZE,
    total: 0,
    totalPages: 0,
  }
  const authoritativeLatest = data?.latestVersionNumber ?? latestVersionNumber

  return (
    <section
      id="version-history"
      aria-labelledby="version-history-heading"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="size-4 text-primary" aria-hidden="true" />
          <h2
            id="version-history-heading"
            className="text-sm font-semibold text-foreground"
          >
            Version history
          </h2>
          {pagination.total > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              ({pagination.total})
            </span>
          ) : null}
        </div>

        {canUploadVersion && typeof onUploadVersion === 'function' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onUploadVersion}
            className="h-8 gap-1.5 bg-white text-xs"
          >
            <UploadCloud className="size-3.5" aria-hidden="true" />
            <span>Upload New Version</span>
          </Button>
        ) : null}
      </div>

      <div className="mt-4">
        {isLoading ? (
          <div role="status" aria-live="polite" className="space-y-2.5">
            <span className="sr-only">Loading version history</span>
            <div className="h-14 animate-pulse rounded-lg bg-secondary" />
            <div className="h-14 animate-pulse rounded-lg bg-secondary" />
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-red-50/70 px-3.5 py-3 text-xs text-red-950"
          >
            <div className="flex items-center gap-2">
              <AlertCircle
                className="size-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <span>
                {error?.message || 'Unable to load version history.'}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => refetch()}
              className="h-7 gap-1 bg-white text-xs"
            >
              <RefreshCw className="size-3" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          </div>
        ) : versions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-background/50 px-4 py-6 text-center">
            <p className="text-sm font-medium text-foreground">
              {authoritativeLatest === 0
                ? 'No tracked versions yet'
                : 'No versions found'}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
              {authoritativeLatest === 0
                ? 'This project was created before version tracking. Upload a new ZIP to start tracking versions.'
                : 'Uploaded versions of this project will appear here.'}
            </p>
            {canUploadVersion && typeof onUploadVersion === 'function' ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onUploadVersion}
                className="mt-4 h-8 gap-1.5 bg-white text-xs"
              >
                <UploadCloud className="size-3.5" aria-hidden="true" />
                <span>Upload New Version</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2.5">
            <ol className="divide-y divide-border rounded-lg border border-border bg-background/40">
              {versions.map((version) => {
                const isLatest =
                  Number.isInteger(authoritativeLatest) &&
                  authoritativeLatest > 0 &&
                  version.versionNumber === authoritativeLatest
                const exactDate = formatExactDateTime(version.createdAt)
                const relativeDate = formatRelativeDate(version.createdAt)

                return (
                  <li
                    key={version.id || `version-${version.versionNumber}`}
                    className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          v{version.versionNumber}
                        </span>
                        {isLatest ? (
                          <Badge
                            variant="outline"
                            className="h-5 rounded-full border-emerald-200 bg-emerald-50 px-2 text-[10px] font-medium text-emerald-800"
                          >
                            Latest
                          </Badge>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          {getSourceLabel(version.source)}
                        </span>
                      </div>

                      {version.versionMessage ? (
                        <p className="break-words text-xs text-foreground">
                          {version.versionMessage}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <GitCommitHorizontal
                            className="size-3.5"
                            aria-hidden="true"
                          />
                          {shortenSha(version.commitSha)}
                        </span>
                        <span
                          title={exactDate || undefined}
                          className="tabular-nums"
                        >
                          {relativeDate}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1 self-start sm:self-center">
                      {!isLatest && canRestoreVersion ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setRestoreTargetVersion(version.versionNumber)
                          }
                          className="h-8 gap-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <RotateCcw className="size-3.5" aria-hidden="true" />
                          <span>Restore</span>
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedVersion(version.versionNumber)}
                        className="h-8 shrink-0 text-xs text-primary hover:bg-accent hover:text-primary-hover"
                      >
                        View Details
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ol>

            {pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isFetching || pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-7 gap-1 bg-white px-2 text-xs"
                  >
                    <ChevronLeft className="size-3.5" aria-hidden="true" />
                    <span>Previous</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      isFetching || pagination.page >= pagination.totalPages
                    }
                    onClick={() =>
                      setPage((p) => Math.min(pagination.totalPages, p + 1))
                    }
                    className="h-7 gap-1 bg-white px-2 text-xs"
                  >
                    <span>Next</span>
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <VersionDetailsDialog
        projectId={projectId}
        versionNumber={selectedVersion}
        isLatest={
          selectedVersion !== null &&
          authoritativeLatest > 0 &&
          selectedVersion === authoritativeLatest
        }
        repositoryUrl={repositoryUrl}
        canRestore={canRestoreVersion}
        onRestore={(versionNum) => {
          setSelectedVersion(null)
          setRestoreTargetVersion(versionNum)
        }}
        open={selectedVersion !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelectedVersion(null)
        }}
      />

      <RestoreVersionDialog
        project={project}
        targetVersionNumber={restoreTargetVersion}
        open={restoreTargetVersion !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setRestoreTargetVersion(null)
        }}
        hasExistingHosting={hasExistingHosting}
        canDeploy={canDeploy}
        onPublishUpdate={onPublishUpdate}
        onRestored={() => {
          onVersionRestored?.()
        }}
        onViewHistory={() => {
          setPage(1)
        }}
      />
    </section>
  )
}

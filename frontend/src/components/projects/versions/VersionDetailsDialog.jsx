import { useState } from 'react'
import { toast } from 'sonner'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  GitCommitHorizontal,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useProjectVersion } from '@/hooks/useProjectVersion'
import {
  formatExactDateTime,
  formatRelativeDate,
  getSafeHttpUrl,
} from '@/utils/projectFormat'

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

const getCommitUrl = (repositoryUrl, commitSha) => {
  const safeRepo = getSafeHttpUrl(repositoryUrl)
  if (!safeRepo || typeof commitSha !== 'string' || !commitSha.trim()) {
    return null
  }
  const normalized = safeRepo.replace(/\/+$/, '').replace(/\.git$/i, '')
  return `${normalized}/commit/${encodeURIComponent(commitSha.trim())}`
}

export const VersionDetailsDialog = ({
  projectId,
  versionNumber,
  isLatest = false,
  repositoryUrl = null,
  canRestore = false,
  onRestore,
  open,
  onOpenChange,
}) => {
  const [buildOpen, setBuildOpen] = useState(false)
  const [copiedSha, setCopiedSha] = useState(false)

  const {
    data: version,
    isLoading,
    isError,
    error,
    refetch,
  } = useProjectVersion(projectId, versionNumber, {
    enabled: Boolean(open && projectId && versionNumber),
  })

  const handleCopySha = async (sha) => {
    if (!sha) return
    try {
      await navigator.clipboard.writeText(sha)
      setCopiedSha(true)
      toast.success('Commit SHA copied')
      window.setTimeout(() => setCopiedSha(false), 1800)
    } catch {
      toast.error('Could not copy commit SHA')
    }
  }

  const commitUrl = getCommitUrl(repositoryUrl, version?.commitSha)
  const buildConfig = version?.buildConfig || {}
  const buildEntries = [
    ['Install command', buildConfig.installCommand],
    ['Build command', buildConfig.buildCommand],
    ['Start command', buildConfig.startCommand],
    ['Output directory', buildConfig.outputDir],
    ['Root directory', buildConfig.rootDirectory],
    ['Package manager', buildConfig.packageManager],
    ['Runtime version', buildConfig.runtimeVersion],
  ].filter(([, val]) => typeof val === 'string' && val.trim().length > 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[500px]">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle>
              Version {versionNumber ? `v${versionNumber}` : 'Details'}
            </DialogTitle>
            {isLatest ? (
              <Badge
                variant="outline"
                className="h-5 rounded-full border-emerald-200 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-800"
              >
                Latest
              </Badge>
            ) : null}
          </div>
          <DialogDescription>
            Immutable source snapshot recorded in your project history.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="space-y-3 py-2">
            <div className="h-14 animate-pulse rounded-lg bg-secondary" />
            <div className="h-24 animate-pulse rounded-lg bg-secondary" />
          </div>
        ) : isError || !version ? (
          <div
            role="alert"
            className="space-y-3 rounded-xl border border-destructive/25 bg-red-50/70 p-4 text-center"
          >
            <AlertCircle
              className="mx-auto size-5 text-destructive"
              aria-hidden="true"
            />
            <p className="text-xs text-red-950">
              {error?.message || 'Unable to load version details.'}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => refetch()}
              className="h-8 gap-1.5 bg-white"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {version.versionMessage ? (
              <div className="rounded-lg border border-border bg-background/60 px-3.5 py-2.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Change note
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {version.versionMessage}
                </p>
              </div>
            ) : null}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Source</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {getSourceLabel(version.source)}
                </dd>
              </div>

              <div>
                <dt className="text-muted-foreground">Created</dt>
                <dd
                  title={formatExactDateTime(version.createdAt) || undefined}
                  className="mt-0.5 font-medium text-foreground tabular-nums"
                >
                  {formatRelativeDate(version.createdAt)}
                </dd>
              </div>

              <div>
                <dt className="text-muted-foreground">Branch</dt>
                <dd className="mt-0.5 font-mono text-foreground">
                  {version.branch || 'main'}
                </dd>
              </div>

              <div>
                <dt className="text-muted-foreground">Files</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                  {typeof version.uploadedFilesCount === 'number'
                    ? `${version.uploadedFilesCount} file${version.uploadedFilesCount === 1 ? '' : 's'}`
                    : '—'}
                </dd>
              </div>

              {version.detectedFramework ? (
                <div>
                  <dt className="text-muted-foreground">Technology</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {version.detectedFramework}
                  </dd>
                </div>
              ) : null}

              {version.uploadedZipFilename ? (
                <div>
                  <dt className="text-muted-foreground">Uploaded archive</dt>
                  <dd className="mt-0.5 truncate font-medium text-foreground">
                    {version.uploadedZipFilename}
                  </dd>
                </div>
              ) : null}
            </dl>

            {/* Commit SHA row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <GitCommitHorizontal
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="font-mono font-medium text-foreground">
                  {shortenSha(version.commitSha)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {version.commitSha ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleCopySha(version.commitSha)}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    {copiedSha ? (
                      <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedSha ? 'Copied' : 'Copy SHA'}</span>
                  </Button>
                ) : null}

                {commitUrl ? (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 bg-white px-2 text-xs"
                  >
                    <a
                      href={commitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink className="size-3" aria-hidden="true" />
                      <span>View GitHub Commit</span>
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Expandable build configuration snapshot */}
            {buildEntries.length > 0 ? (
              <div className="rounded-lg border border-border bg-background/60">
                <button
                  type="button"
                  onClick={() => setBuildOpen((prev) => !prev)}
                  aria-expanded={buildOpen}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>Build configuration snapshot</span>
                  {buildOpen ? (
                    <ChevronUp className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {buildOpen ? (
                  <dl className="space-y-2 border-t border-border px-3.5 py-3 text-xs">
                    {buildEntries.map(([label, val]) => (
                      <div key={label} className="flex items-start justify-between gap-3">
                        <dt className="shrink-0 text-muted-foreground">{label}</dt>
                        <dd className="break-all text-right font-mono text-foreground">
                          {val}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter>
          {!isLatest && canRestore && typeof onRestore === 'function' ? (
            <Button
              type="button"
              onClick={() => onRestore(versionNumber)}
              className="min-h-10 gap-1.5 sm:min-h-9"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              <span>Restore Version</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange?.(false)}
            className="min-h-10 bg-white sm:min-h-9"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { Loader2, UploadCloud } from 'lucide-react'
import { formatFileSize } from '@/utils/fileFormat'

export const VersionUploadProgress = ({
  fileName,
  loadedBytes = 0,
  totalBytes = 0,
  uploadPercent = null,
}) => {
  const isTransferComplete =
    uploadPercent !== null && uploadPercent >= 100
  const hasRealProgress =
    uploadPercent !== null && Number.isFinite(uploadPercent)

  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-4 rounded-xl border border-violet-200/80 bg-accent/40 p-5"
    >
      <div className="flex items-start gap-3">
        <div
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white text-primary shadow-xs ring-1 ring-violet-200/80"
        >
          {isTransferComplete ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <UploadCloud className="size-5" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">
            {isTransferComplete
              ? 'Processing your project files...'
              : 'Uploading your project...'}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {fileName || 'project.zip'}
          </p>
        </div>

        {hasRealProgress && !isTransferComplete ? (
          <span className="shrink-0 text-xs font-semibold text-primary tabular-nums">
            {Math.round(uploadPercent)}%
          </span>
        ) : null}
      </div>

      {/* Progress bar: determinate during real transfer, indeterminate while saving snapshot */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-violet-100">
        {isTransferComplete ? (
          <div className="h-full w-2/5 animate-pulse rounded-full bg-primary" />
        ) : hasRealProgress ? (
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
            style={{ width: `${Math.max(4, Math.min(100, uploadPercent))}%` }}
          />
        ) : (
          <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {isTransferComplete
            ? 'Updating repository snapshot and recording version history'
            : totalBytes > 0
              ? `${formatFileSize(loadedBytes)} of ${formatFileSize(totalBytes)} transferred`
              : 'Preparing upload...'}
        </span>
        <span className="shrink-0">Please keep this window open</span>
      </div>
    </div>
  )
}

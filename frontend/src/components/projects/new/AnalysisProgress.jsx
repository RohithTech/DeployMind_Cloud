import { motion, useReducedMotion } from 'motion/react'
import {
  CheckCircle2,
  Cloud,
  FileArchive,
  LayoutDashboard,
  Loader2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { formatFileSize } from '@/utils/fileFormat'
import { STAGED_STATUS_LABELS } from '@/services/stagedUpload.service'

const STAGE_LABELS = Object.freeze({
  uploaded: 'Waiting for worker',
  queued: 'Waiting for worker',
  staged_upload_retrieved: 'Preparing staged upload',
  zip_validation: 'Validating ZIP archive',
  source_extraction: 'Extracting project files',
  framework_detection: 'Detecting framework',
  persisting_analysis: 'Saving analysis result',
  analyzed: 'Analysis completed',
  failed: 'Analysis failed',
})

export const AnalysisProgress = ({
  file,
  uploadPercent = null,
  isAccepted = false,
  processingStatus = null,
  processingStage = null,
  processingProgress = 0,
  queueState = null,
  onCancel,
  onGoToDashboard,
}) => {
  const prefersReducedMotion = useReducedMotion()

  const isTransferring =
    !isAccepted &&
    typeof uploadPercent === 'number' &&
    Number.isFinite(uploadPercent) &&
    uploadPercent >= 0 &&
    uploadPercent < 100

  const isRecoveryRequired = queueState === 'recovery_required'
  const statusLabel = isRecoveryRequired
    ? 'Recovery pending'
    : STAGED_STATUS_LABELS[processingStatus] || 'Waiting for analysis'
  const stageLabel =
    STAGE_LABELS[processingStage] ||
    (processingStatus === 'analyzing'
      ? 'Processing project files'
      : 'Waiting for worker')

  const clampedWorkerProgress = Math.max(
    0,
    Math.min(100, Number(processingProgress) || 0)
  )
  const showWorkerProgressBar =
    processingStatus === 'analyzing' || clampedWorkerProgress > 0

  return (
    <motion.section
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      role="status"
      aria-live="polite"
      aria-busy={!isAccepted || processingStatus !== 'ready'}
      className="rounded-xl border border-border bg-card px-5 py-10 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-8 sm:py-12"
    >
      <div className="mx-auto flex max-w-md flex-col items-center">
        {/* Emblem: Checkmark when accepted for background processing, loader during transfer */}
        <div
          className={`relative flex size-16 items-center justify-center rounded-2xl ring-1 ${
            isAccepted
              ? 'bg-emerald-50 text-emerald-600 ring-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-400 dark:ring-emerald-800/60'
              : 'bg-accent text-primary ring-primary/20'
          }`}
        >
          {isAccepted ? (
            <CheckCircle2 className="size-8" strokeWidth={1.7} aria-hidden="true" />
          ) : (
            <Cloud className="size-8" strokeWidth={1.7} aria-hidden="true" />
          )}
          {!isAccepted || processingStatus === 'analyzing' || processingStatus === 'analysis_queued' ? (
            <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-card shadow-xs ring-1 ring-border">
              <Loader2
                className="size-3.5 animate-spin text-primary"
                aria-hidden="true"
              />
            </span>
          ) : null}
        </div>

        <h3 className="mt-5 text-lg font-semibold text-foreground">
          {isAccepted
            ? 'Project submitted successfully'
            : isTransferring
              ? 'Uploading your project...'
              : 'Submitting project...'}
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {isAccepted
            ? 'Your project has been uploaded and queued for background analysis. You can safely leave this page while we process your project.'
            : isTransferring
              ? 'Transferring your ZIP archive to DeployMind. Please keep this tab open until upload completes.'
              : 'Confirming your upload and queueing background analysis.'}
        </p>

        {/* Selected file chip */}
        {file ? (
          <div className="mt-5 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
            <FileArchive
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="min-w-0 break-all font-medium text-foreground">
              {file.name}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums">
              {formatFileSize(file.size)}
            </span>
          </div>
        ) : null}

        {/* Separated Progress Section */}
        <div className="mt-6 w-full max-w-sm space-y-2.5">
          {isAccepted ? (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Queue status</span>
                <Badge
                  variant={isRecoveryRequired ? 'destructive' : 'secondary'}
                  className="text-xs font-medium"
                >
                  {statusLabel}
                </Badge>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                {showWorkerProgressBar ? (
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300"
                    style={{ width: `${clampedWorkerProgress}%` }}
                  />
                ) : (
                  <motion.div
                    className="h-full w-2/5 rounded-full bg-primary/70"
                    initial={prefersReducedMotion ? { x: '75%' } : { x: '-100%' }}
                    animate={prefersReducedMotion ? { x: '75%' } : { x: '260%' }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : {
                            duration: 1.6,
                            ease: 'easeInOut',
                            repeat: Infinity,
                          }
                    }
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{stageLabel}</span>
                {showWorkerProgressBar ? (
                  <span className="font-medium text-foreground tabular-nums">
                    {clampedWorkerProgress}%
                  </span>
                ) : (
                  <span>Queued</span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                {isTransferring ? (
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-150"
                    style={{ width: `${Math.round(uploadPercent)}%` }}
                  />
                ) : (
                  <motion.div
                    className="h-full w-2/5 rounded-full bg-primary/85"
                    initial={prefersReducedMotion ? { x: '75%' } : { x: '-100%' }}
                    animate={prefersReducedMotion ? { x: '75%' } : { x: '260%' }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : {
                            duration: 1.4,
                            ease: 'easeInOut',
                            repeat: Infinity,
                          }
                    }
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {isTransferring
                    ? 'Uploading archive...'
                    : 'Queueing background analysis...'}
                </span>
                {isTransferring ? (
                  <span className="font-medium text-foreground tabular-nums">
                    {Math.round(uploadPercent)}%
                  </span>
                ) : (
                  <span>Please wait</span>
                )}
              </div>
            </>
          )}
        </div>

        {/* Actions: navigation after acceptance, cancel only during transfer/submission */}
        {isAccepted ? (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
            {onGoToDashboard ? (
              <Button
                type="button"
                size="sm"
                onClick={onGoToDashboard}
                className="h-9 gap-1.5 px-4"
              >
                <LayoutDashboard className="size-3.5" aria-hidden="true" />
                <span>Go to Dashboard</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancel}
              className="mt-7 h-9 gap-1.5 px-4"
            >
              <X className="size-3.5" aria-hidden="true" />
              <span>{isTransferring ? 'Cancel Upload' : 'Cancel'}</span>
            </Button>
            <p className="mt-2.5 text-[11px] text-muted-foreground">
              Canceling stops waiting in your browser and keeps your selected
              ZIP file.
            </p>
          </>
        )}

        {isAccepted ? (
          <p className="mt-3 text-[11px] text-muted-foreground">
            You can stay here to watch live progress or return anytime from your
            Dashboard.
          </p>
        ) : null}
      </div>
    </motion.section>
  )
}

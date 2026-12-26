import { motion, useReducedMotion } from 'motion/react'
import {
  CheckCircle2,
  CloudUpload,
  FileArchive,
  LayoutDashboard,
  Loader2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatFileSize } from '@/utils/fileFormat'
import { STAGED_STATUS_LABELS } from '@/services/stagedUpload.service'

export const CreateProjectProgress = ({
  file,
  projectName,
  uploadPercent = null,
  stage = 'creating',
  technology = null,
  isAccepted = false,
  processingStatus = null,
  processingProgress = 0,
  onGoToDashboard = null,
}) => {
  const prefersReducedMotion = useReducedMotion()

  const isTransferring =
    !isAccepted &&
    stage === 'uploading' &&
    typeof uploadPercent === 'number' &&
    Number.isFinite(uploadPercent) &&
    uploadPercent >= 0 &&
    uploadPercent < 100

  const progressPct = Math.max(
    0,
    Math.min(100, Number(processingProgress) || 0)
  )

  const statusLabel =
    STAGED_STATUS_LABELS[processingStatus] || 'Preparing project'

  return (
    <motion.section
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
      }
      role="status"
      aria-live="polite"
      aria-busy={processingStatus !== 'consumed'}
      className="rounded-xl border border-border bg-card px-5 py-10 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-8 sm:py-12"
    >
      <div className="mx-auto flex max-w-md flex-col items-center">
        <div
          className={`relative flex size-14 items-center justify-center rounded-2xl ring-1 ${
            isAccepted
              ? 'bg-emerald-50 text-emerald-600 ring-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-400 dark:ring-emerald-800/60'
              : 'bg-accent text-primary ring-primary/20'
          }`}
        >
          {isAccepted ? (
            <CheckCircle2 className="size-7" strokeWidth={1.7} aria-hidden="true" />
          ) : (
            <CloudUpload className="size-7" strokeWidth={1.7} aria-hidden="true" />
          )}
          {processingStatus !== 'consumed' ? (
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
            ? 'Project submitted'
            : isTransferring
              ? 'Uploading archive...'
              : 'Submitting project...'}
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {isAccepted
            ? 'Your project is being prepared in the background. You can safely leave this page.'
            : isTransferring
              ? 'Sending your ZIP file securely to DeployMind.'
              : 'Confirming your project configuration.'}
        </p>

        {projectName || file ? (
          <div className="mt-4 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
            <FileArchive
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="min-w-0 break-all font-medium text-foreground">
              {projectName || file?.name}
            </span>
            {file?.size ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">
                  {formatFileSize(file.size)}
                </span>
              </>
            ) : null}
          </div>
        ) : null}

        {technology ? (
          <p className="mt-2 text-xs font-medium text-primary">
            {technology}
          </p>
        ) : null}

        <div className="mt-6 w-full max-w-sm space-y-2">
          {isAccepted ? (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Status</span>
              <Badge variant="secondary" className="text-xs font-medium">
                {statusLabel}
              </Badge>
            </div>
          ) : null}

          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            {isAccepted && progressPct > 0 ? (
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${progressPct}%` }}
              />
            ) : isTransferring ? (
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
        </div>

        {onGoToDashboard ? (
          <Button
            type="button"
            size="sm"
            onClick={onGoToDashboard}
            className="mt-6 h-9 gap-1.5 px-4"
          >
            <LayoutDashboard className="size-3.5" aria-hidden="true" />
            <span>Go to Dashboard</span>
          </Button>
        ) : null}
      </div>
    </motion.section>
  )
}

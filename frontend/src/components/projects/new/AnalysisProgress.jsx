import { motion, useReducedMotion } from 'motion/react'
import { Cloud, FileArchive, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatFileSize } from '@/utils/fileFormat'

export const AnalysisProgress = ({
  file,
  uploadPercent = null,
  onCancel,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const isTransferring =
    typeof uploadPercent === 'number' &&
    Number.isFinite(uploadPercent) &&
    uploadPercent >= 0 &&
    uploadPercent < 100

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
      aria-busy="true"
      className="rounded-xl border border-border bg-card px-5 py-10 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-8 sm:py-12"
    >
      <div className="mx-auto flex max-w-md flex-col items-center">
        {/* Subtle animated cloud/processing emblem */}
        <div className="relative flex size-16 items-center justify-center rounded-2xl bg-accent text-primary ring-1 ring-violet-200/80">
          <Cloud className="size-8" strokeWidth={1.7} aria-hidden="true" />
          <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-white shadow-xs ring-1 ring-border">
            <Loader2
              className="size-3.5 animate-spin text-primary"
              aria-hidden="true"
            />
          </span>
        </div>

        <h3 className="mt-5 text-lg font-semibold text-foreground">
          Analysing your project...
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Detecting frameworks and deployment configuration.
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

        {/* Honest progress indicator: real upload bytes vs indeterminate server processing */}
        <div className="mt-6 w-full max-w-sm space-y-2">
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
                : 'Processing archive on the server...'}
            </span>
            {isTransferring ? (
              <span className="font-medium text-foreground tabular-nums">
                {Math.round(uploadPercent)}%
              </span>
            ) : (
              <span>Please wait</span>
            )}
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          className="mt-7 h-9 gap-1.5 px-4"
        >
          <X className="size-3.5" aria-hidden="true" />
          <span>Cancel Analysis</span>
        </Button>

        <p className="mt-2.5 text-[11px] text-muted-foreground">
          Canceling stops waiting in your browser and keeps your selected ZIP
          file.
        </p>
      </div>
    </motion.section>
  )
}

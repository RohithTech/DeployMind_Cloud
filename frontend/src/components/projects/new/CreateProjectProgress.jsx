import { motion, useReducedMotion } from 'motion/react'
import { CloudUpload, FileArchive, Loader2 } from 'lucide-react'
import { formatFileSize } from '@/utils/fileFormat'

const STAGE_COPY = {
  uploading: {
    heading: 'Uploading your project...',
    detail: 'Sending your ZIP file securely to DeployMind.',
    barLabel: 'Uploading your project...',
  },
  saving_settings: {
    heading: 'Saving your project settings...',
    detail: 'Applying your custom configuration to the saved project.',
    barLabel: 'Saving your project settings...',
  },
  creating: {
    heading: 'Creating your project...',
    detail: 'Preparing your GitHub repository and saving your project.',
    barLabel: 'Processing your project...',
  },
}

export const CreateProjectProgress = ({
  file,
  projectName,
  uploadPercent = null,
  stage = 'creating',
}) => {
  const prefersReducedMotion = useReducedMotion()
  const isTransferring =
    stage === 'uploading' &&
    typeof uploadPercent === 'number' &&
    Number.isFinite(uploadPercent) &&
    uploadPercent >= 0 &&
    uploadPercent < 100

  const activeStage = isTransferring
    ? STAGE_COPY.uploading
    : stage === 'saving_settings'
      ? STAGE_COPY.saving_settings
      : STAGE_COPY.creating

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
        <div className="relative flex size-16 items-center justify-center rounded-2xl bg-accent text-primary ring-1 ring-violet-200/80">
          <CloudUpload className="size-8" strokeWidth={1.7} aria-hidden="true" />
          <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-white shadow-xs ring-1 ring-border">
            <Loader2
              className="size-3.5 animate-spin text-primary"
              aria-hidden="true"
            />
          </span>
        </div>

        <h3 className="mt-5 text-lg font-semibold text-foreground">
          {activeStage.heading}
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {activeStage.detail}
        </p>

        {file ? (
          <div className="mt-5 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
            <FileArchive
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="min-w-0 break-all font-medium text-foreground">
              {projectName || file.name}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums">
              {formatFileSize(file.size)}
            </span>
          </div>
        ) : null}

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
            <span>{activeStage.barLabel}</span>
            {isTransferring ? (
              <span className="font-medium text-foreground tabular-nums">
                {Math.round(uploadPercent)}%
              </span>
            ) : (
              <span>Please wait</span>
            )}
          </div>
        </div>

        <p className="mt-6 text-xs text-muted-foreground">
          Please keep this page open until confirmation arrives from the server.
        </p>
      </div>
    </motion.section>
  )
}

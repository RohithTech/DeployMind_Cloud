import { useState } from 'react'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export const DeploymentWarnings = ({ readiness }) => {
  const [techOpen, setTechOpen] = useState(false)
  const showMissingFrameworkWarning = Boolean(readiness?.missingFramework)

  if (!showMissingFrameworkWarning) {
    return null
  }

  return (
    <section
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50/70 p-4 dark:border-red-500/35 dark:bg-red-950/35 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="mt-0.5 size-5 shrink-0 text-destructive dark:text-red-400"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <h4 className="text-sm font-semibold text-foreground dark:text-red-100">
            We couldn&apos;t identify your project&apos;s technology
          </h4>
          <p className="text-xs leading-relaxed text-muted-foreground dark:text-red-200/85">
            Your project cannot be published yet because its technology was not
            saved. Please re-analyse your project or check its setup before
            trying again.
          </p>
          <button
            type="button"
            onClick={() => setTechOpen((prev) => !prev)}
            aria-expanded={techOpen}
            className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-foreground/80 hover:text-foreground dark:text-red-200 dark:hover:text-red-50"
          >
            <span>Technical details</span>
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-150',
                techOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>
          {techOpen ? (
            <p className="rounded-md border border-red-200/80 bg-white/80 px-2.5 py-1.5 font-mono text-[11px] text-foreground dark:border-red-500/30 dark:bg-red-950/60 dark:text-red-100">
              Missing field: detectedFramework
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}

import { useState } from 'react'
import { CheckCircle2, ChevronDown, Clock, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getFriendlyReadinessCheck } from '@/utils/deploymentGuidance'

export const DeploymentReadiness = ({ checks = [] }) => {
  const [expanded, setExpanded] = useState(false)

  const friendlyChecks = checks.map(getFriendlyReadinessCheck)
  const passedChecks = friendlyChecks.filter((c) => c.status === 'pass')
  const runtimeChecks = friendlyChecks.filter((c) => c.status === 'warn')
  const failedChecks = friendlyChecks.filter((c) => c.status === 'fail')

  const hasBlockers = failedChecks.length > 0

  const summary = hasBlockers
    ? {
        heading: 'Your project needs attention',
        description: 'Fix the items below before publishing your website.',
        containerClass:
          'border-red-200 bg-red-50/60 dark:border-red-500/35 dark:bg-red-950/35',
        iconClass: 'text-destructive dark:text-red-400',
        Icon: XCircle,
      }
    : {
        heading: 'Project settings are ready',
        description:
          runtimeChecks.length > 0
            ? 'Repository access will be verified during publishing.'
            : 'All required project checks are confirmed.',
        containerClass:
          'border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/35 dark:bg-emerald-950/35',
        iconClass: 'text-success dark:text-emerald-400',
        Icon: CheckCircle2,
      }

  const SummaryIcon = summary.Icon
  const detailItems = [...passedChecks, ...runtimeChecks]

  return (
    <section
      aria-labelledby="deployment-readiness-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
    >
      <div className="mb-4">
        <h3
          id="deployment-readiness-heading"
          className="text-base font-semibold text-foreground"
        >
          Readiness check
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Checked from your saved project settings.
        </p>
      </div>

      {/* Concise summary banner */}
      <div
        className={cn(
          'flex items-start gap-2.5 rounded-xl border p-4',
          summary.containerClass
        )}
      >
        <SummaryIcon
          className={cn('mt-0.5 size-5 shrink-0', summary.iconClass)}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {summary.heading}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {summary.description}
          </p>
        </div>
      </div>

      {/* Actual blocking issues always visible */}
      {failedChecks.length > 0 ? (
        <ul className="mt-4 space-y-2" aria-label="Items needing attention">
          {failedChecks.map((check) => (
            <li
              key={check.id}
              className="flex items-start gap-2.5 rounded-lg border border-red-200/80 bg-red-50/40 px-3.5 py-2.5 dark:border-red-500/30 dark:bg-red-950/25"
            >
              <XCircle
                className="mt-0.5 size-4 shrink-0 text-destructive dark:text-red-400"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground dark:text-red-100">
                  {check.label}
                </p>
                {check.message ? (
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground dark:text-red-200/80">
                    {check.message}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {/* Collapsible technical checklist separating confirmed vs runtime checks */}
      {detailItems.length > 0 ? (
        <div className="mt-4 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-controls="readiness-technical-checklist"
            className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>View technical checklist</span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 transition-transform duration-150',
                expanded && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {expanded ? (
            <ul
              id="readiness-technical-checklist"
              className="mt-2.5 divide-y divide-border/70 rounded-lg border border-border/70 bg-background/50 px-3.5"
            >
              {passedChecks.map((check) => (
                <li
                  key={check.id}
                  className="flex items-start gap-2.5 py-2.5 text-xs"
                >
                  <CheckCircle2
                    className="mt-0.5 size-3.5 shrink-0 text-success"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{check.label}</p>
                    {check.technicalMessage ? (
                      <p className="mt-0.5 break-words text-muted-foreground">
                        {check.technicalMessage}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
              {runtimeChecks.map((check) => (
                <li
                  key={check.id}
                  className="flex items-start gap-2.5 py-2.5 text-xs"
                >
                  <Clock
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">
                      {check.label}{' '}
                      <span className="font-normal text-muted-foreground">
                        (checked during publishing)
                      </span>
                    </p>
                    {check.technicalMessage ? (
                      <p className="mt-0.5 break-words text-muted-foreground">
                        {check.technicalMessage}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

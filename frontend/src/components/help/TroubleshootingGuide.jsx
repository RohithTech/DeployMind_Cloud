import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, ChevronDown, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { getDeploymentGuidance } from '@/utils/deploymentGuidance'
import { TROUBLESHOOTING_ISSUES } from '@/constants/helpContent'

const resolveGuidance = (issue) => {
  if (!issue.guidance) return null
  return getDeploymentGuidance(
    issue.guidance.mode || 'failed',
    issue.guidance.deployment || null,
    issue.guidance.error || null
  )
}

export const TroubleshootingGuide = ({ focusTargetId = null }) => {
  const [query, setQuery] = useState('')
  const visibleIssues = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return TROUBLESHOOTING_ISSUES
    return TROUBLESHOOTING_ISSUES.filter((issue) =>
      [
        issue.title,
        issue.whatHappened,
        ...issue.possibleCauses,
        ...issue.nextSteps,
        ...issue.errorCodes,
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    )
  }, [query])

  useEffect(() => {
    if (!focusTargetId) return
    const target = document.getElementById(focusTargetId)
    if (!(target instanceof HTMLDetailsElement)) return
    target.open = true
    target.scrollIntoView({ block: 'start' })
  }, [focusTargetId])

  return (
    <div className="space-y-4">
      <header className="rounded-xl border border-orange-100 bg-orange-50/60 p-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Search an error or choose a problem to see simple steps. Possible
          causes are not confirmed diagnoses; check the deployment logs for
          details about your particular attempt.
        </p>
      </header>

      <div className="relative">
        <label htmlFor="troubleshooting-search" className="sr-only">
          Search common problems and error codes
        </label>
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id="troubleshooting-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search a problem or error code..."
          className="h-11 bg-white pl-10 text-base"
        />
      </div>
      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {visibleIssues.length} {visibleIssues.length === 1 ? 'problem' : 'problems'}
      </p>

      <div className="space-y-2">
        {visibleIssues.length ? (
          visibleIssues.map((issue) => {
            const guidance = resolveGuidance(issue)

            return (
              <details
                key={issue.id}
                id={`troubleshooting-${issue.id}`}
                className="group scroll-mt-24 rounded-xl border border-border bg-white"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <AlertCircle
                    className="size-4 shrink-0 text-orange-600"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                    {issue.title}
                  </span>
                  <ChevronDown
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </summary>
                <div className="space-y-4 border-t border-border/70 px-4 py-4">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      What happened?
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {guidance?.explanation || issue.whatHappened}
                    </p>
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Possible reason
                    </h3>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
                      {issue.possibleCauses.map((cause) => (
                        <li key={cause}>{cause}</li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      What to do next
                    </h3>
                    <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
                      {(guidance?.steps || issue.nextSteps).map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  {issue.errorCodes.length ? (
                    <details className="rounded-lg border border-border/70 bg-background/60">
                      <summary className="flex min-h-10 cursor-pointer items-center px-3 text-xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        Show technical error details
                      </summary>
                      <ul className="flex flex-wrap gap-1.5 border-t border-border/70 px-3 py-2">
                        {issue.errorCodes.map((code) => (
                          <li key={code}>
                            <code className="break-all rounded bg-secondary px-1.5 py-0.5 text-xs text-foreground">
                              {code}
                            </code>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              </details>
            )
          })
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            No matching problems. Try a different phrase or error code.
          </p>
        )}
      </div>
    </div>
  )
}

import { AlertTriangle, KeyRound } from 'lucide-react'

export const AnalysisWarnings = ({ result }) => {
  const warnings = Array.isArray(result?.warnings) ? result.warnings : []
  const envVars = Array.isArray(result?.requiredEnvironmentVariables)
    ? result.requiredEnvironmentVariables
    : []

  if (warnings.length === 0 && envVars.length === 0) {
    return null
  }

  return (
    <div className="space-y-4">
      {warnings.length > 0 ? (
        <section
          role="region"
          aria-label="Analysis warnings"
          className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5"
        >
          <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>Warnings & notes</span>
          </h3>
          <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-amber-800">
            {warnings.map((warning, index) => (
              <li key={index} className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-600" />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {envVars.length > 0 ? (
        <section
          aria-labelledby="required-env-heading"
          className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        >
          <h3
            id="required-env-heading"
            className="flex items-center gap-2 text-sm font-semibold text-foreground"
          >
            <KeyRound className="size-4 text-primary" aria-hidden="true" />
            <span>Required environment variable names</span>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Only variable names are detected. Configure their secret values
            directly on your hosting provider — never inside your ZIP archive.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {envVars.map((envName) => (
              <code
                key={envName}
                className="rounded-md border border-border bg-background px-2.5 py-1 font-mono text-xs text-foreground"
              >
                {envName}
              </code>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}

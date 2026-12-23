import { AlertTriangle, CheckCircle2, Cloud } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { evaluateProviderCompatibility } from '@/utils/providerCompatibility'

export const ProviderRecommendations = ({ result }) => {
  const compatibility = evaluateProviderCompatibility({
    detectedFramework: result?.framework || null,
    providerCompatibility: result?.providerCompatibility || null,
    recommendedProvider: result?.recommendedProvider || null,
  })
  const { providers, supportedIds, recommendedProviderId, unsupportedMessage } =
    compatibility

  return (
    <section
      aria-labelledby="provider-recommendations-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div>
        <h3
          id="provider-recommendations-heading"
          className="flex items-center gap-2 text-base font-semibold text-foreground"
        >
          <Cloud className="size-4 text-primary" aria-hidden="true" />
          <span>Hosting compatibility</span>
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Based on DeployMind&apos;s currently supported hosting adapters
          (Render and Cloudflare Pages). Nothing is published yet.
        </p>
      </div>

      {supportedIds.length === 0 ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/75 p-4 text-xs leading-relaxed text-amber-900"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold">
              {unsupportedMessage ||
                'We recognised your project, but publishing is not available for this technology yet.'}
            </p>
            <p className="mt-1">
              Detected technology: <strong>{result?.framework || 'Unknown'}</strong>.
              You can still save this project to your GitHub workspace, or adjust
              your project before publishing.
            </p>
          </div>
        </div>
      ) : null}

      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {providers.map((provider) => {
          const isRecommended =
            provider.id === recommendedProviderId && provider.supported

          return (
            <li
              key={provider.id}
              className={cn(
                'rounded-xl border p-4 transition-colors',
                isRecommended
                  ? 'border-primary/60 bg-accent/50'
                  : provider.supported
                    ? 'border-border bg-card'
                    : 'border-border/70 bg-background/60 opacity-85'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">
                  {provider.name}
                </span>

                {isRecommended ? (
                  <Badge
                    variant="outline"
                    className="h-5 gap-1 rounded-full border-violet-200 bg-white px-2 text-[11px] font-medium text-primary"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>Recommended</span>
                  </Badge>
                ) : provider.supported ? (
                  <Badge
                    variant="outline"
                    className="h-5 rounded-full border-emerald-200 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-700"
                  >
                    Supported
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="h-5 rounded-full border-slate-200 bg-slate-100 px-2 text-[11px] font-medium text-slate-600"
                  >
                    Unavailable
                  </Badge>
                )}
              </div>

              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {provider.supported ? provider.description : provider.reason}
              </p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

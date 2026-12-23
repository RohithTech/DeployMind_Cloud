import { forwardRef } from 'react'
import { CheckCircle2, Cloud, Sparkles } from 'lucide-react'
import { CloudflareLogo, RenderLogo } from '@/components/projects/HostingProviderBadge'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const PROVIDER_ICONS = {
  cloudflare: CloudflareLogo,
  render: RenderLogo,
}

export const ProviderCard = forwardRef(
  (
    {
      provider,
      isSelected = false,
      isRecommended = false,
      tabIndex = 0,
      onSelect,
      onKeyDown,
    },
    ref
  ) => {
    const Icon = PROVIDER_ICONS[provider.id] ?? Cloud
    const isDisabled = !provider.supported

    const handleKeyDown = (event) => {
      if (onKeyDown) {
        onKeyDown(event)
        if (event.defaultPrevented) return
      }
      if (isDisabled) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onSelect?.(provider.id)
      }
    }

    return (
      <div
        ref={ref}
        role="radio"
        tabIndex={isDisabled ? -1 : tabIndex}
        aria-checked={isSelected}
        aria-disabled={isDisabled || undefined}
        onClick={() => {
          if (!isDisabled) onSelect?.(provider.id)
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative flex h-full flex-col rounded-xl border p-5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40',
          isDisabled
            ? 'cursor-not-allowed border-border/70 bg-secondary/40 opacity-85'
            : isSelected
              ? 'cursor-pointer border-primary bg-accent/60 ring-1 ring-primary/25'
              : 'cursor-pointer border-border bg-card hover:border-violet-200 hover:bg-background/50'
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              aria-hidden="true"
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-lg border',
                isDisabled
                  ? 'border-border bg-white text-muted-foreground'
                  : isSelected
                    ? 'border-violet-200 bg-white text-primary'
                    : 'border-border bg-background text-foreground'
              )}
            >
              <Icon className="size-5" />
            </div>

            <div className="min-w-0">
              <h4 className="break-words text-sm font-semibold text-foreground">
                {provider.name}
              </h4>
              <p className="text-xs text-muted-foreground">
                {provider.hostingType}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isRecommended && !isDisabled ? (
              <Badge
                variant="outline"
                className="h-5 gap-1 rounded-full border-violet-200 bg-white px-2 text-[10px] font-medium text-primary"
              >
                <Sparkles className="size-2.5" aria-hidden="true" />
                <span>Recommended</span>
              </Badge>
            ) : !isDisabled ? (
              <Badge
                variant="outline"
                className="h-5 rounded-full border-emerald-200 bg-emerald-50 px-2 text-[10px] font-medium text-emerald-700"
              >
                Compatible
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="h-5 rounded-full border-slate-200 bg-slate-100 px-2 text-[10px] font-medium text-slate-600"
              >
                Unavailable
              </Badge>
            )}

            {isSelected && !isDisabled ? (
              <CheckCircle2
                className="size-5 text-primary"
                aria-hidden="true"
              />
            ) : null}
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {provider.description}
        </p>

        <div className="mt-4 space-y-2 border-t border-border/70 pt-3">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Supported technologies
          </p>
          <div className="flex flex-wrap gap-1.5">
            {provider.supportedFrameworks.map((fw) => (
              <span
                key={fw}
                className="rounded-md border border-border/80 bg-white/80 px-2 py-0.5 text-[11px] text-foreground"
              >
                {fw}
              </span>
            ))}
          </div>
        </div>

        {isDisabled ? (
          <p className="mt-3 rounded-lg border border-border bg-white/80 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            This hosting platform doesn&apos;t currently support your project
            type.
          </p>
        ) : provider.isLinkedAlready ? (
          <p className="mt-3 text-xs font-medium text-primary">
            Already connected — publishing will update the existing site.
          </p>
        ) : null}
      </div>
    )
  }
)

ProviderCard.displayName = 'ProviderCard'

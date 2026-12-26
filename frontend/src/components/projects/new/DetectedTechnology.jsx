import { Cloud, Code2, Layers } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { cn } from '@/lib/utils'
import { evaluateProviderCompatibility } from '@/utils/providerCompatibility'

const formatProjectType = (type) => {
  if (!type) return '—'
  if (type.toLowerCase() === 'ssr') return 'SSR'
  return type.charAt(0).toUpperCase() + type.slice(1)
}

export const DetectedTechnology = ({ result }) => {
  const framework = result?.framework || result?.detectedFramework || null
  const compatibility = evaluateProviderCompatibility({
    detectedFramework: framework,
    providerCompatibility: result?.providerCompatibility || null,
    recommendedProvider: result?.recommendedProvider || null,
  })
  const recommendedProvider = compatibility.providers.find(
    (p) => p.id === compatibility.recommendedProviderId && p.supported
  )

  const cards = [
    {
      label: 'Detected technology',
      value: framework || 'Unknown',
      customIcon: <TechnologyIcon framework={framework} variant="avatar" />,
    },
    {
      label: 'Language',
      value: result?.language || '—',
      icon: Code2,
      iconClassName: 'bg-sky-50 text-sky-700',
    },
    {
      label: 'Project type',
      value: formatProjectType(result?.projectType),
      icon: Layers,
      iconClassName: 'bg-slate-100 text-slate-700',
    },
    {
      label: 'Suggested hosting',
      value: recommendedProvider ? recommendedProvider.name : 'Not supported yet',
      customIcon: recommendedProvider ? (
        <div
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-white"
        >
          <HostingProviderLogo provider={recommendedProvider.id} className="size-5" />
        </div>
      ) : null,
      icon: Cloud,
      iconClassName: 'bg-amber-50 text-amber-700',
    },
  ]

  return (
    <section
      aria-labelledby="detected-tech-heading"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <h3 id="detected-tech-heading" className="sr-only">
        Project overview
      </h3>
      {cards.map((card) => {
        const Icon = card.icon
        return (
          <div
            key={card.label}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          >
            {card.customIcon ? (
              card.customIcon
            ) : (
              <div
                aria-hidden="true"
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-[10px]',
                  card.iconClassName
                )}
              >
                <Icon className="size-5" strokeWidth={1.9} />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{card.label}</p>
              <p className="break-words text-sm font-semibold text-foreground">
                {card.value}
              </p>
            </div>
          </div>
        )
      })}
    </section>
  )
}

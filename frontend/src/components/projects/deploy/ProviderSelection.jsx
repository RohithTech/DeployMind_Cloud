import { useRef } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import { ProviderCard } from '@/components/projects/deploy/ProviderCard'

export const ProviderSelection = ({
  compatibility,
  selectedProviderId,
  onSelectProvider,
}) => {
  const { providers, supportedIds, recommendedProviderId, autoSelectedProviderId } =
    compatibility
  const cardRefs = useRef({})

  const handleRadioKeyDown = (event, currentProviderId) => {
    const isNext = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    const isPrev = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    if (!isNext && !isPrev) return

    event.preventDefault()
    if (supportedIds.length === 0) return

    const currentIndex = supportedIds.indexOf(currentProviderId)
    const startIndex = currentIndex === -1 ? 0 : currentIndex
    const nextIndex = isNext
      ? (startIndex + 1) % supportedIds.length
      : (startIndex - 1 + supportedIds.length) % supportedIds.length
    const nextId = supportedIds[nextIndex]

    onSelectProvider?.(nextId)
    const target = cardRefs.current[nextId]
    if (target && typeof target.focus === 'function') {
      target.focus()
    }
  }

  return (
    <section
      aria-labelledby="provider-selection-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
    >
      <div className="mb-4">
        <h3
          id="provider-selection-heading"
          className="text-base font-semibold text-foreground"
        >
          Choose hosting platform
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Use your mouse or arrow keys to select a compatible platform for your
          website.
        </p>
      </div>

      {autoSelectedProviderId ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-violet-200/80 bg-accent/60 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
          <Info
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <p>
            Only{' '}
            <strong>
              {providers.find((p) => p.id === autoSelectedProviderId)?.name}
            </strong>{' '}
            currently supports your project&apos;s technology, so it has been
            selected for you.
          </p>
        </div>
      ) : null}

      {supportedIds.length === 0 ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/75 px-3.5 py-3 text-xs leading-relaxed text-amber-900"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <p>
            Neither Render nor Cloudflare Pages currently supports this
            project&apos;s technology. Review the readiness summary below for
            next steps.
          </p>
        </div>
      ) : null}

      <div
        role="radiogroup"
        aria-label="Hosting platform"
        className="grid grid-cols-1 gap-4 md:grid-cols-2"
      >
        {providers.map((provider) => {
          const isSelected = selectedProviderId === provider.id
          const isFirstEnabled = supportedIds[0] === provider.id
          const rovingTabIndex = provider.supported
            ? isSelected || (!selectedProviderId && isFirstEnabled)
              ? 0
              : -1
            : -1

          return (
            <ProviderCard
              key={provider.id}
              ref={(node) => {
                if (node) {
                  cardRefs.current[provider.id] = node
                } else {
                  delete cardRefs.current[provider.id]
                }
              }}
              provider={provider}
              isSelected={isSelected}
              isRecommended={provider.id === recommendedProviderId}
              tabIndex={rovingTabIndex}
              onSelect={onSelectProvider}
              onKeyDown={(event) => handleRadioKeyDown(event, provider.id)}
            />
          )
        })}
      </div>
    </section>
  )
}

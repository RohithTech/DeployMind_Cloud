import { cn } from '@/lib/utils'

/**
 * Authentic Render brand mark (near-black on light backgrounds).
 */
export const RenderLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="currentColor"
      d="M17.4 2.5a4.6 4.6 0 0 0-4.5 3.6c-.4 1.9-2.1 3.3-4.1 3.3H5.2A2.2 2.2 0 0 0 3 11.6v9.9h5.6v-5.7a2.1 2.1 0 0 1 2.1-2.1h6.7a4.6 4.6 0 0 0 4.6-4.6V7.1a4.6 4.6 0 0 0-4.6-4.6z"
    />
  </svg>
)

/**
 * Authentic Cloudflare orange cloud brand mark.
 */
export const CloudflareLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#F38020"
      d="M16.9 17.5H6.2a3.3 3.3 0 0 1-.4-6.6 4.6 4.6 0 0 1 8.8-1.4 3.5 3.5 0 0 1 2.3 8z"
    />
    <path
      fill="#FAAE40"
      d="M18.4 17.5h-1.8a3.2 3.2 0 0 0-.3-5.6 2.8 2.8 0 0 1 4.1 2.5 3.1 3.1 0 0 1-2 3.1z"
    />
  </svg>
)

export const HostingProviderLogo = ({ provider, className }) => {
  const key = String(provider || '').trim().toLowerCase()
  if (key.includes('render')) {
    return <RenderLogo className={cn('size-4 shrink-0', className)} />
  }
  if (key.includes('cloudflare')) {
    return <CloudflareLogo className={cn('size-4 shrink-0', className)} />
  }
  return null
}

export const HostingProviderBadge = ({ provider, className }) => {
  const key = String(provider || '').trim().toLowerCase()

  if (key.includes('render')) {
    return (
      <span
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-900 whitespace-nowrap dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-100',
          className
        )}
      >
        <RenderLogo className="size-3.5 shrink-0" />
        <span>Render</span>
      </span>
    )
  }

  if (key.includes('cloudflare')) {
    return (
      <span
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md border border-orange-200/80 bg-orange-50/70 px-2.5 text-xs font-medium text-slate-900 whitespace-nowrap dark:border-orange-500/35 dark:bg-orange-500/12 dark:text-orange-100',
          className
        )}
      >
        <CloudflareLogo className="size-4 shrink-0" />
        <span>Cloudflare Pages</span>
      </span>
    )
  }

  return null
}

/**
 * Renders branded badges strictly from stored hostingProvider labels.
 * Never infers live status or renders merely recommended providers.
 */
export const HostingProviderBadges = ({ hostingProvider, className }) => {
  if (!hostingProvider || typeof hostingProvider !== 'string') {
    return <span className="text-xs text-muted-foreground">Not connected</span>
  }

  const providers = hostingProvider
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  if (providers.length === 0) {
    return <span className="text-xs text-muted-foreground">Not connected</span>
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {providers.map((provider) => (
        <HostingProviderBadge key={provider} provider={provider} />
      ))}
    </div>
  )
}

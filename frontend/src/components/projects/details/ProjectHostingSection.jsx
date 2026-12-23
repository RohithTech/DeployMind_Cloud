import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  Copy,
  ExternalLink,
  Rocket,
} from 'lucide-react'
import { CloudflareLogo, RenderLogo } from '@/components/projects/HostingProviderBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { evaluateProviderCompatibility } from '@/utils/providerCompatibility'

const CopyUrlButton = ({ url, label }) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    if (!url || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleCopy}
      aria-label={`Copy ${label} URL`}
      className="min-h-10 gap-1.5 bg-white sm:min-h-8"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      <span>{copied ? 'Copied' : 'Copy URL'}</span>
    </Button>
  )
}

const ProviderDetailCard = ({
  icon: Icon,
  providerLabel,
  resourceLabel,
  resourceName,
  liveUrl,
  isConnected,
}) => {
  const safeUrl = getSafeHttpUrl(liveUrl)

  return (
    <article className="min-w-0 rounded-lg border border-border bg-background/50 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white text-primary ring-1 ring-border"
          >
            <Icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">
              {providerLabel}
            </h3>
            <p className="truncate text-xs text-muted-foreground">
              {isConnected ? resourceLabel : 'Not connected'}
            </p>
          </div>
        </div>

        <Badge
          variant="secondary"
          className={
            isConnected
              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border border-border bg-secondary text-muted-foreground'
          }
        >
          {isConnected ? 'Connected' : 'Not connected'}
        </Badge>
      </div>

      {isConnected ? (
        <div className="mt-3 space-y-2.5 border-t border-border/70 pt-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">
              {resourceLabel}
            </p>
            <p className="mt-0.5 break-all font-mono text-xs font-medium text-foreground">
              {resourceName || '—'}
            </p>
          </div>

          {safeUrl ? (
            <div className="space-y-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Stored website URL
                </p>
                <p className="mt-0.5 break-all font-mono text-xs text-foreground">
                  {safeUrl}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="min-h-10 gap-1.5 bg-white sm:min-h-8"
                >
                  <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    <span>Visit Website</span>
                  </a>
                </Button>
                <CopyUrlButton url={safeUrl} label={providerLabel} />
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No website URL stored yet. Live status is checked on the Deploy page.
            </p>
          )}
        </div>
      ) : null}
    </article>
  )
}

export const ProjectHostingSection = ({ project, canDeploy = false }) => {
  const renderProvider = project?.providers?.render
  const cloudflareProvider = project?.providers?.cloudflare
  const hasRender = Boolean(renderProvider?.serviceId)
  const hasCloudflare = Boolean(
    cloudflareProvider?.projectId || cloudflareProvider?.projectName
  )
  const hasAnyProvider = hasRender || hasCloudflare
  const compatibility = evaluateProviderCompatibility(project)
  const isUnsupportedTechnology = compatibility.recognizedButUnsupported

  return (
    <section
      aria-labelledby="project-hosting-heading"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5"
    >
      <div className="mb-3.5">
        <h2
          id="project-hosting-heading"
          className="text-base font-semibold text-foreground"
        >
          Hosting platforms
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Connected services store your hosting link. Live status is not assumed
          without checking the provider.
        </p>
      </div>

      {!hasAnyProvider ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 px-4 py-7 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-accent text-primary">
            <Rocket className="size-5" aria-hidden="true" />
          </div>
          <p className="mt-2.5 text-sm font-medium text-foreground">
            {isUnsupportedTechnology
              ? 'Publishing not available yet'
              : 'Not published yet'}
          </p>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
            {isUnsupportedTechnology
              ? compatibility.unsupportedMessage
              : 'Connect this project to Render or Cloudflare Pages to publish your website.'}
          </p>
          {canDeploy && !isUnsupportedTechnology && project?.id ? (
            <Button
              asChild
              size="sm"
              className="mt-3.5 min-h-10 gap-1.5 px-4 sm:min-h-9"
            >
              <Link to={`/projects/${encodeURIComponent(project.id)}/deploy`}>
                <Rocket className="size-3.5" aria-hidden="true" />
                <span>Publish Website</span>
              </Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          <ProviderDetailCard
            icon={RenderLogo}
            providerLabel="Render"
            resourceLabel="Service name"
            resourceName={renderProvider?.serviceName || renderProvider?.serviceId}
            liveUrl={renderProvider?.liveUrl}
            isConnected={hasRender}
          />
          <ProviderDetailCard
            icon={CloudflareLogo}
            providerLabel="Cloudflare Pages"
            resourceLabel="Project name"
            resourceName={
              cloudflareProvider?.projectName || cloudflareProvider?.projectId
            }
            liveUrl={cloudflareProvider?.liveUrl}
            isConnected={hasCloudflare}
          />
        </div>
      )}
    </section>
  )
}

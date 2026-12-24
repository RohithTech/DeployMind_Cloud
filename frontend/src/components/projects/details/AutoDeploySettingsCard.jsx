import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Zap } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { updateDeploymentSettings } from '@/services/project.service'
import { formatDisplayHost, getSafeHttpUrl } from '@/utils/projectFormat'
import { cn } from '@/lib/utils'

const PROVIDER_LABELS = {
  render: 'Render',
  cloudflare: 'Cloudflare Pages',
}

export const AutoDeploySettingsCard = ({
  project,
  disabled = false,
  onUpdated,
}) => {
  const [isSaving, setIsSaving] = useState(false)

  if (!project) return null

  const connectedProviders = [
    project.providers?.render?.serviceId
      ? {
          id: 'render',
          label: PROVIDER_LABELS.render,
          url: getSafeHttpUrl(project.providers.render.liveUrl),
        }
      : null,
    project.providers?.cloudflare?.projectName
      ? {
          id: 'cloudflare',
          label: PROVIDER_LABELS.cloudflare,
          url: getSafeHttpUrl(project.providers.cloudflare.liveUrl),
        }
      : null,
  ].filter(Boolean)

  const autoDeploy = project.deploymentSettings?.autoDeploy || {
    enabled: false,
    providers: [],
  }
  const enabled = Boolean(autoDeploy.enabled)
  const selectedProviders = Array.isArray(autoDeploy.providers)
    ? autoDeploy.providers
    : []

  const saveSettings = async (nextEnabled, nextProviders) => {
    if (!project.id || isSaving || disabled) return
    setIsSaving(true)
    try {
      const outcome = await updateDeploymentSettings(project.id, {
        autoDeploy: nextEnabled,
        providers: nextProviders,
      })
      toast.success(
        nextEnabled
          ? 'Automatic deployment enabled'
          : 'Automatic deployment disabled'
      )
      onUpdated?.(outcome.deploymentSettings)
    } catch (err) {
      toast.error('Could not update automatic deployment', {
        description: err?.message || 'Please try again.',
      })
    } finally {
      setIsSaving(false)
    }
  }

  const handleToggle = () => {
    if (connectedProviders.length === 0) return
    if (enabled) {
      saveSettings(false, selectedProviders)
      return
    }
    const defaults =
      selectedProviders.length > 0
        ? selectedProviders
        : connectedProviders.length === 1
          ? [connectedProviders[0].id]
          : [connectedProviders[0].id]
    saveSettings(true, defaults)
  }

  const handleToggleProvider = (providerId) => {
    if (!enabled) return
    const exists = selectedProviders.includes(providerId)
    if (exists && selectedProviders.length === 1) {
      toast.info('At least one hosting platform must remain selected while enabled.')
      return
    }
    const next = exists
      ? selectedProviders.filter((id) => id !== providerId)
      : [...selectedProviders, providerId]
    saveSettings(true, next)
  }

  return (
    <section
      aria-labelledby="auto-deploy-heading"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            aria-hidden="true"
            className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-primary"
          >
            <Zap className="size-4" />
          </div>
          <div className="min-w-0">
            <h2
              id="auto-deploy-heading"
              className="text-sm font-semibold text-foreground"
            >
              Automatic Deployment
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Automatically publish your website whenever a new version is
              successfully saved.
            </p>
          </div>
        </div>

        {connectedProviders.length > 0 ? (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Toggle automatic deployment"
            disabled={isSaving || disabled}
            onClick={handleToggle}
            className={cn(
              'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              enabled ? 'bg-primary' : 'bg-secondary border border-border'
            )}
          >
            {isSaving ? (
              <Loader2 className="mx-auto size-3.5 animate-spin text-foreground" />
            ) : (
              <span
                className={cn(
                  'inline-block size-4 rounded-full bg-white shadow-xs transition-transform',
                  enabled ? 'translate-x-6' : 'translate-x-1'
                )}
              />
            )}
          </button>
        ) : null}
      </div>

      {connectedProviders.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border bg-background/50 px-3 py-2.5 text-xs text-muted-foreground">
          Publish your website once to enable automatic deployment for future
          updates.
        </p>
      ) : enabled ? (
        <div className="mt-3.5 space-y-2 border-t border-border pt-3">
          <p className="text-[11px] font-medium text-muted-foreground">
            Target hosting platform{connectedProviders.length > 1 ? 's' : ''}
          </p>
          <div className="space-y-2">
            {connectedProviders.map((prov) => {
              const checked = selectedProviders.includes(prov.id)
              return (
                <label
                  key={prov.id}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors',
                    checked
                      ? 'border-primary/50 bg-accent/45'
                      : 'border-border bg-background/40 hover:bg-secondary/40'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isSaving || disabled}
                      onChange={() => handleToggleProvider(prov.id)}
                      className="size-3.5 accent-primary"
                    />
                    <HostingProviderLogo provider={prov.id} className="size-4" />
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{prov.label}</p>
                      {prov.url ? (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {formatDisplayHost(prov.url)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium',
                      checked
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-secondary text-muted-foreground'
                    )}
                  >
                    {checked ? 'Auto' : 'Manual'}
                  </span>
                </label>
              )
            })}
          </div>
        </div>
      ) : null}
    </section>
  )
}

import { Globe, Loader2, Rocket } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatDisplayHost, getSafeHttpUrl } from '@/utils/projectFormat'

const PROVIDER_LABELS = {
  render: 'Render',
  cloudflare: 'Cloudflare Pages',
}

export const PublishUpdateDialog = ({
  open,
  onOpenChange,
  project,
  provider,
  isSubmitting = false,
  onConfirm,
}) => {
  const providerKey = provider === 'render' ? 'render' : 'cloudflare'
  const providerLabel = PROVIDER_LABELS[providerKey]
  const versionNumber = Number.isInteger(project?.latestVersionNumber)
    ? project.latestVersionNumber
    : 0
  const rawUrl =
    providerKey === 'render'
      ? project?.providers?.render?.liveUrl
      : project?.providers?.cloudflare?.liveUrl
  const productionUrl = getSafeHttpUrl(rawUrl)
  const displayHost = productionUrl ? formatDisplayHost(productionUrl) : null

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSubmitting) onOpenChange?.(nextOpen)
      }}
    >
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Publish your update?</DialogTitle>
          <DialogDescription>
            Your updated website will use the existing hosting service and
            website address.
          </DialogDescription>
        </DialogHeader>

        <dl className="space-y-2.5 rounded-xl border border-border bg-background/60 p-3.5 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-xs text-muted-foreground">Project</dt>
            <dd className="min-w-0 truncate font-medium text-foreground">
              {project?.name || 'Untitled project'}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3">
            <dt className="text-xs text-muted-foreground">Source version</dt>
            <dd>
              {versionNumber > 0 ? (
                <Badge
                  variant="outline"
                  className="h-5 rounded-full border-violet-200 bg-accent/60 px-2 font-mono text-[11px] font-semibold text-primary"
                >
                  v{versionNumber}
                </Badge>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Latest saved source
                </span>
              )}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3">
            <dt className="text-xs text-muted-foreground">Hosting platform</dt>
            <dd className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <HostingProviderLogo provider={providerKey} className="size-4" />
              <span>{providerLabel}</span>
            </dd>
          </div>

          {displayHost ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-xs text-muted-foreground">Website address</dt>
              <dd className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{displayHost}</span>
              </dd>
            </div>
          ) : null}
        </dl>

        <DialogFooter className="mt-1">
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => onOpenChange?.(false)}
            className="min-h-10 bg-white sm:min-h-9"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              onOpenChange?.(false)
              onConfirm?.(providerKey)
            }}
            className="min-h-10 gap-1.5 sm:min-h-9"
          >
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Rocket className="size-4" aria-hidden="true" />
            )}
            <span>Publish Update</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

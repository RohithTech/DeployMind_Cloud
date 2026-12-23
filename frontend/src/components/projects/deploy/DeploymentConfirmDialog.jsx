import { Globe, Lock, Rocket } from 'lucide-react'
import { HostingProviderLogo } from '@/components/projects/HostingProviderBadge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const DeploymentConfirmDialog = ({
  open,
  onOpenChange,
  project,
  providerId,
  isSubmitting = false,
  onConfirm,
}) => {
  const providerMeta = PROVIDER_DEFINITIONS.find((p) => p.id === providerId)
  const gh = project?.github || {}
  const isPrivate = project?.visibility === 'private'
  const VisibilityIcon = isPrivate ? Lock : Globe

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSubmitting) onOpenChange(nextOpen)
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Rocket className="size-4 text-primary" aria-hidden="true" />
            <span>Publish your website?</span>
          </DialogTitle>
          <DialogDescription>
            Confirm your publishing details before starting.
          </DialogDescription>
        </DialogHeader>

        <dl className="divide-y divide-border/70 rounded-xl border border-border bg-background/60 px-4 py-1 text-xs">
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Project name</dt>
            <dd className="min-w-0 break-all text-right font-medium text-foreground">
              {project?.name || '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Hosting platform</dt>
            <dd className="inline-flex min-w-0 items-center gap-1.5 text-right font-medium text-foreground">
              <HostingProviderLogo provider={providerId} className="size-4" />
              <span>{providerMeta?.name || providerId || '—'}</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Repository visibility</dt>
            <dd className="inline-flex items-center gap-1.5 text-right font-medium text-foreground">
              <VisibilityIcon
                className="size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <span>{isPrivate ? 'Private' : 'Public'}</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Source branch</dt>
            <dd className="min-w-0 break-all text-right font-mono font-medium text-foreground">
              {gh.defaultBranch || 'main'}
            </dd>
          </div>
        </dl>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {isPrivate
            ? 'Your website will be publicly accessible. Your GitHub repository will remain private.'
            : 'Your website and GitHub repository will be publicly accessible.'}
        </p>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isSubmitting}
            onClick={onConfirm}
            className="gap-2 bg-primary text-primary-foreground hover:bg-primary-hover"
          >
            <Rocket className="size-4" aria-hidden="true" />
            <span>Publish Website</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

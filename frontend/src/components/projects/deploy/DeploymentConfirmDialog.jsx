import { Globe, Loader2, Lock, Rocket } from 'lucide-react'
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
  const build = project?.buildConfig || {}
  const isPrivate = project?.visibility === 'private'
  const VisibilityIcon = isPrivate ? Lock : Globe
  const shortSha = gh.lastCommitSha ? String(gh.lastCommitSha).slice(0, 7) : null

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSubmitting) onOpenChange(nextOpen)
      }}
    >
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Rocket className="size-4 text-primary" aria-hidden="true" />
            <span>Confirm cloud deployment</span>
          </DialogTitle>
          <DialogDescription>
            Your deployment will be queued and processed in the background. You
            can safely leave or refresh the page after submission.
          </DialogDescription>
        </DialogHeader>

        <dl className="divide-y divide-border/70 rounded-xl border border-border bg-background/60 px-4 py-1 text-xs">
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Project</dt>
            <dd className="min-w-0 break-all text-right font-medium text-foreground">
              {project?.name || '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Cloud provider</dt>
            <dd className="inline-flex min-w-0 items-center gap-1.5 text-right font-medium text-foreground">
              <HostingProviderLogo provider={providerId} className="size-4" />
              <span>{providerMeta?.name || providerId || '—'}</span>
            </dd>
          </div>
          {project?.latestVersionNumber ? (
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">Version</dt>
              <dd className="font-mono font-medium text-foreground">
                v{project.latestVersionNumber}
                {shortSha ? ` (${shortSha})` : ''}
              </dd>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-muted-foreground">Repository</dt>
            <dd className="inline-flex items-center gap-1.5 text-right font-medium text-foreground">
              <VisibilityIcon
                className="size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <span>
                {gh.name || '—'} ({isPrivate ? 'Private' : 'Public'})
              </span>
            </dd>
          </div>
          {build.buildCommand ? (
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">Build command</dt>
              <dd className="truncate font-mono text-foreground">
                {build.buildCommand}
              </dd>
            </div>
          ) : null}
          {build.outputDir ? (
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">Output dir</dt>
              <dd className="font-mono text-foreground">{build.outputDir}</dd>
            </div>
          ) : null}
        </dl>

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
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Rocket className="size-4" aria-hidden="true" />
            )}
            <span>{isSubmitting ? 'Queueing...' : 'Deploy Now'}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

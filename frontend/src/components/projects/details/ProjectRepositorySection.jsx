import { useState } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  GitBranch,
  GitCommitHorizontal,
  Lock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getSafeHttpUrl } from '@/utils/projectFormat'

export const ProjectRepositorySection = ({ project }) => {
  const [copiedSha, setCopiedSha] = useState(false)
  const gh = project?.github
  const hasRepo = Boolean(gh && (gh.name || gh.repositoryUrl))
  const safeRepoUrl = getSafeHttpUrl(gh?.repositoryUrl)
  const commitSha =
    typeof gh?.lastCommitSha === 'string' && gh.lastCommitSha.trim()
      ? gh.lastCommitSha.trim()
      : null
  const shortSha = commitSha ? commitSha.slice(0, 7) : null
  const visibility =
    project?.visibility === 'public'
      ? 'Public'
      : project?.visibility === 'private'
        ? 'Private'
        : null
  const VisibilityIcon = project?.visibility === 'public' ? Eye : Lock

  const handleCopySha = async () => {
    if (!commitSha || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(commitSha)
      setCopiedSha(true)
      window.setTimeout(() => setCopiedSha(false), 1800)
    } catch {
      setCopiedSha(false)
    }
  }

  return (
    <section
      aria-labelledby="project-repo-heading"
      className="rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-5"
    >
      <div className="mb-3.5">
        <h2
          id="project-repo-heading"
          className="text-base font-semibold text-foreground"
        >
          GitHub repository
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Source code repository linked to this project.
        </p>
      </div>

      {!hasRepo ? (
        <div className="rounded-lg border border-dashed border-border bg-background/60 p-5 text-center">
          <p className="text-sm font-medium text-foreground">
            No GitHub repository linked
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Upload your project ZIP to create and link a repository.
          </p>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border bg-background/50 p-3.5">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">
              Repository
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 break-all font-mono text-xs font-semibold text-foreground">
              <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>{gh.owner ? `${gh.owner}/${gh.name}` : gh.name}</span>
            </p>
          </div>

          <dl className="grid grid-cols-1 gap-2.5 border-t border-border/70 pt-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Visibility</dt>
              <dd className="mt-0.5 inline-flex items-center gap-1 font-medium text-foreground">
                <VisibilityIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>{visibility || '—'}</span>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Default branch</dt>
              <dd className="mt-0.5 font-mono font-medium text-foreground">
                {gh.defaultBranch || 'main'}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Latest commit</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2">
                {commitSha ? (
                  <>
                    <span
                      title={commitSha}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 font-mono text-xs font-medium text-foreground"
                    >
                      <GitCommitHorizontal
                        className="size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      {shortSha}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopySha}
                      aria-label="Copy full commit SHA"
                      className="min-h-9 gap-1.5 bg-white sm:min-h-7"
                    >
                      {copiedSha ? (
                        <Check
                          className="size-3.5 text-emerald-600"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedSha ? 'Copied' : 'Copy SHA'}</span>
                    </Button>
                  </>
                ) : (
                  <span className="text-muted-foreground">No commit recorded</span>
                )}
              </dd>
            </div>
          </dl>

          {safeRepoUrl ? (
            <div className="border-t border-border/70 pt-3">
              <Button
                asChild
                variant="outline"
                size="sm"
                className="min-h-10 gap-1.5 bg-white sm:min-h-8"
              >
                <a href={safeRepoUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  <span>Open GitHub Repository</span>
                </a>
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}

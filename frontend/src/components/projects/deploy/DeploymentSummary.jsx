import { useState } from 'react'
import { ChevronDown, ExternalLink, GitBranch } from 'lucide-react'
import { HostingProviderBadge } from '@/components/projects/HostingProviderBadge'
import { TechnologyIcon } from '@/components/projects/TechnologyIcon'
import { cn } from '@/lib/utils'
import { getSafeHttpUrl } from '@/utils/projectFormat'
import { PROVIDER_DEFINITIONS } from '@/utils/providerCompatibility'

export const DeploymentSummary = ({ project, selectedProviderId }) => {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const gh = project?.github || {}
  const cfg = project?.buildConfig || {}
  const safeRepoUrl = getSafeHttpUrl(gh.repositoryUrl)
  const providerMeta = PROVIDER_DEFINITIONS.find(
    (p) => p.id === selectedProviderId
  )
  const shortSha = gh.lastCommitSha ? String(gh.lastCommitSha).slice(0, 7) : null

  const primaryRows = [
    { label: 'Project name', value: project?.name || '—' },
    {
      label: 'Technology',
      value: project?.detectedFramework ? (
        <span className="inline-flex items-center gap-1.5">
          <TechnologyIcon framework={project.detectedFramework} variant="inline" />
          <span>{project.detectedFramework}</span>
        </span>
      ) : (
        '—'
      ),
    },
    {
      label: 'Hosting platform',
      value: providerMeta ? (
        <HostingProviderBadge provider={providerMeta.name} />
      ) : (
        'Not selected'
      ),
    },
    {
      label: 'Repository visibility',
      value: project?.visibility
        ? project.visibility.charAt(0).toUpperCase() +
          project.visibility.slice(1)
        : '—',
    },
  ]

  const buildRows = [
    {
      label: 'Build command',
      value:
        project?.detectedFramework === 'HTML/CSS/JS' && !cfg.buildCommand
          ? 'Not required'
          : cfg.buildCommand || '—',
      mono: Boolean(cfg.buildCommand),
    },
    {
      label: 'Install command',
      value: cfg.installCommand || 'None / default',
      mono: Boolean(cfg.installCommand),
    },
    { label: 'Output directory', value: cfg.outputDir || '—', mono: true },
    { label: 'Root directory', value: cfg.rootDirectory || '.', mono: true },
    { label: 'Repository branch', value: gh.defaultBranch || '—' },
    { label: 'Commit SHA', value: shortSha || '—', mono: true },
    ...(gh.name
      ? [
          {
            label: 'GitHub repository',
            value: gh.owner ? `${gh.owner}/${gh.name}` : gh.name,
            link: safeRepoUrl,
          },
        ]
      : []),
  ]

  return (
    <section
      aria-labelledby="deployment-summary-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
    >
      <div className="mb-4">
        <h3
          id="deployment-summary-heading"
          className="text-base font-semibold text-foreground"
        >
          Publishing summary
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Read-only summary of what will be published.
        </p>
      </div>

      <dl className="divide-y divide-border/70">
        {primaryRows.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-0.5 py-2.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <dt className="shrink-0 text-xs font-medium text-muted-foreground">
              {row.label}
            </dt>
            <dd className="min-w-0 break-words text-left text-sm font-medium text-foreground sm:text-right">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 border-t border-border/70 pt-3">
        <button
          type="button"
          onClick={() => setSettingsOpen((prev) => !prev)}
          aria-expanded={settingsOpen}
          aria-controls="deploy-build-settings"
          className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>View build settings</span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 transition-transform duration-150',
              settingsOpen && 'rotate-180'
            )}
            aria-hidden="true"
          />
        </button>

        {settingsOpen ? (
          <dl
            id="deploy-build-settings"
            className="mt-2.5 divide-y divide-border/70 rounded-lg border border-border/70 bg-background/50 px-3.5"
          >
            {buildRows.map((row) => (
              <div
                key={row.label}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <dt className="shrink-0 text-xs text-muted-foreground">
                  {row.label}
                </dt>
                <dd className="min-w-0 text-left sm:text-right">
                  {row.link ? (
                    <a
                      href={row.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <GitBranch
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-all">{row.value}</span>
                      <ExternalLink
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                    </a>
                  ) : row.mono ? (
                    <code className="inline-block min-w-0 max-w-full break-all whitespace-pre-wrap rounded border border-border bg-white px-2 py-0.5 font-mono text-[11px] text-foreground">
                      {row.value}
                    </code>
                  ) : (
                    <span className="text-xs font-medium text-foreground">
                      {row.value}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </section>
  )
}

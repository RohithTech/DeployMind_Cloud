import { useId, useState } from 'react'
import { Check, ChevronDown, Copy, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const CopyValueButton = ({ value, label }) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    if (!value || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
      className="size-9 shrink-0 text-muted-foreground hover:bg-secondary hover:text-foreground sm:size-7"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
    </Button>
  )
}

const ConfigRow = ({ label, value, hint }) => (
  <div className="min-w-0 rounded-lg border border-border/70 bg-background/50 p-3">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <dt className="text-xs font-medium text-foreground">{label}</dt>
        <dd className="mt-1 break-all rounded-md bg-white px-2.5 py-1.5 font-mono text-xs text-foreground ring-1 ring-border">
          {value}
        </dd>
        {hint ? (
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
      <CopyValueButton value={value} label={label} />
    </div>
  </div>
)

export const ProjectBuildConfigSection = ({ project }) => {
  const panelId = useId()
  const [isOpen, setIsOpen] = useState(false)

  const cfg = project?.buildConfig || {}
  const isStaticHtml = project?.detectedFramework === 'HTML/CSS/JS'

  const rows = [
    !isStaticHtml && cfg.installCommand
      ? {
          label: 'Install command',
          value: cfg.installCommand,
          hint: 'Installs packages before building your project.',
        }
      : null,
    !isStaticHtml && cfg.buildCommand
      ? {
          label: 'Build command',
          value: cfg.buildCommand,
          hint: 'Creates the production files that get published.',
        }
      : null,
    !isStaticHtml && cfg.startCommand
      ? {
          label: 'Start command',
          value: cfg.startCommand,
          hint: 'Starts the application server when applicable.',
        }
      : null,
    cfg.outputDir
      ? {
          label: 'Output directory',
          value: cfg.outputDir,
          hint: isStaticHtml
            ? 'Folder containing your static HTML, CSS, and JS files.'
            : 'Folder containing the built website files.',
        }
      : null,
    cfg.rootDirectory
      ? {
          label: 'Root directory',
          value: cfg.rootDirectory,
          hint: 'Subfolder inside the repository where this project lives.',
        }
      : null,
    !isStaticHtml && cfg.packageManager
      ? {
          label: 'Package manager',
          value: cfg.packageManager,
          hint: 'Tool used to install dependencies.',
        }
      : null,
    !isStaticHtml && cfg.runtimeVersion
      ? {
          label: 'Runtime version',
          value: cfg.runtimeVersion,
          hint: 'Expected language runtime version.',
        }
      : null,
  ].filter(Boolean)

  return (
    <section
      aria-labelledby="project-build-config-heading"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/70 text-primary"
          >
            <Settings2 className="size-4" />
          </span>
          <div className="min-w-0">
            <h2
              id="project-build-config-heading"
              className="text-base font-semibold text-foreground"
            >
              Build settings
            </h2>
            <p className="text-xs text-muted-foreground">
              {rows.length > 0
                ? 'Read-only commands and folders saved for this project.'
                : 'No build settings recorded yet.'}
            </p>
          </div>
        </div>

        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
            isOpen && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {isOpen ? (
        <div id={panelId} className="border-t border-border p-4 sm:p-5">
          {rows.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {isStaticHtml
                ? 'Plain HTML/CSS/JS websites do not require build commands.'
                : 'No saved build configuration values were found for this project.'}
            </p>
          ) : (
            <dl className="grid grid-cols-1 gap-2.5">
              {rows.map((row) => (
                <ConfigRow
                  key={row.label}
                  label={row.label}
                  value={row.value}
                  hint={row.hint}
                />
              ))}
            </dl>
          )}
        </div>
      ) : null}
    </section>
  )
}

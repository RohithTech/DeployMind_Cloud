import { useState } from 'react'
import { Check, Copy, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'

const isNoCommandValue = (value) =>
  !value || /^none(?:\s+required)?$/i.test(String(value).trim())

const CopyCommandButton = ({ value, label }) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    if (!value || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Ignore clipboard permission errors silently
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      onClick={handleCopy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      className="shrink-0 text-muted-foreground hover:bg-secondary hover:text-foreground"
    >
      {copied ? (
        <Check className="size-3.5 text-success" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
    </Button>
  )
}

export const BuildConfiguration = ({ result }) => {
  const config = result?.configuration || {}
  const isStaticNoBuild =
    result?.projectType === 'static' &&
    isNoCommandValue(config.buildCommand)

  const rows = [
    {
      label: 'Root directory',
      value: result?.rootDirectory || '.',
      isCommand: false,
      copyable: Boolean(result?.rootDirectory),
    },
    {
      label: 'Package manager',
      value: result?.packageManager || '—',
      isCommand: false,
      copyable: false,
    },
    {
      label: 'Install command',
      value: isNoCommandValue(config.installCommand)
        ? 'None required'
        : config.installCommand,
      isCommand: !isNoCommandValue(config.installCommand),
      copyable: !isNoCommandValue(config.installCommand),
    },
    {
      label: 'Build command',
      value: isStaticNoBuild
        ? 'Not required for static HTML/CSS/JS project'
        : isNoCommandValue(config.buildCommand)
          ? 'None required'
          : config.buildCommand,
      isCommand: !isNoCommandValue(config.buildCommand),
      copyable: !isNoCommandValue(config.buildCommand),
    },
    {
      label: 'Start command',
      value: isNoCommandValue(config.startCommand)
        ? '—'
        : config.startCommand,
      isCommand: !isNoCommandValue(config.startCommand),
      copyable: !isNoCommandValue(config.startCommand),
    },
    {
      label: 'Output directory',
      value: config.outputDir || '—',
      isCommand: Boolean(config.outputDir),
      copyable: Boolean(config.outputDir),
    },
  ]

  return (
    <section
      aria-labelledby="build-config-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            id="build-config-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Terminal className="size-4 text-primary" aria-hidden="true" />
            <span>Build configuration</span>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Read-only configuration detected from your project archive.
          </p>
        </div>
      </div>

      <dl className="mt-4 divide-y divide-border/70">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-1.5 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <dt className="shrink-0 text-xs font-medium text-muted-foreground sm:w-36">
              {row.label}
            </dt>
            <dd className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:justify-end">
              {row.isCommand ? (
                <code className="block min-w-0 max-w-full break-all whitespace-pre-wrap rounded-md border border-border bg-background px-2.5 py-1 font-mono text-xs text-foreground">
                  {row.value}
                </code>
              ) : (
                <span className="text-sm text-foreground">{row.value}</span>
              )}

              {row.copyable ? (
                <CopyCommandButton value={row.value} label={row.label} />
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

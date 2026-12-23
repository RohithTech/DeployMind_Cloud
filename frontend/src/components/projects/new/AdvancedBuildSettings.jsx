import { useState } from 'react'
import {
  AlertCircle,
  ChevronDown,
  HelpCircle,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { PACKAGE_MANAGER_OPTIONS } from '@/validations/project.schema'

const SELECT_CLASSES =
  'h-9 w-full appearance-none rounded-lg border border-input bg-background/60 pl-3 pr-8 text-sm text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60'

const FIELD_TOOLTIPS = {
  packageManager: 'The tool used to install your project dependencies.',
  rootDirectory: 'The folder containing your application.',
  installCommand: 'Installs the packages your project needs.',
  buildCommand: 'Prepares your application for publishing.',
  outputDir: 'The folder containing your finished website.',
  startCommand: 'Starts your application when required.',
  runtimeVersion:
    'The version of the environment used to run your application.',
}

const FieldLabelWithTooltip = ({ htmlFor, label, tip }) => {
  const [open, setOpen] = useState(false)

  return (
    <div className="mb-1.5 flex items-center gap-1.5">
      <label
        htmlFor={htmlFor}
        className="text-xs font-medium text-foreground"
      >
        {label}
      </label>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`About ${label}`}
            onClick={(event) => {
              event.preventDefault()
              setOpen((prev) => !prev)
            }}
            onBlur={() => setOpen(false)}
            className="inline-flex size-11 -my-2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:my-0 sm:size-6"
          >
            <HelpCircle className="size-3.5" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[240px] text-xs">
          {tip}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export const AdvancedBuildSettings = ({
  projectType,
  isStaticNoBuild,
  values,
  errors = {},
  isModified = false,
  onChange,
  onReset,
  disabled = false,
}) => {
  const [expanded, setExpanded] = useState(false)
  const isStatic = projectType === 'static'

  const renderFieldError = (fieldKey) =>
    errors?.[fieldKey] ? (
      <p
        id={`cfg-${fieldKey}-error`}
        role="alert"
        className="mt-1 flex items-start gap-1 text-xs font-medium text-destructive"
      >
        <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
        <span>{errors[fieldKey]}</span>
      </p>
    ) : null

  return (
    <section
      aria-labelledby="advanced-build-heading"
      className="rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls="advanced-build-panel"
        className="flex w-full items-center justify-between gap-3 rounded-xl px-5 py-4 text-left transition-colors hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <SlidersHorizontal
            className="size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h3
              id="advanced-build-heading"
              className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground"
            >
              <span>Advanced settings</span>
              {isModified ? (
                <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-primary">
                  Modified
                </span>
              ) : null}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Optional. Most projects work fine with our recommended defaults.
            </p>
          </div>
        </div>

        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
            expanded && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <div
          id="advanced-build-panel"
          className="space-y-4 border-t border-border px-5 py-5 sm:px-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Only edit these if your project needs custom setup commands.
              Private environment secrets are not collected here.
            </p>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled || !isModified}
              onClick={onReset}
              className="h-7 gap-1 px-2.5"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>Reset to Detected Defaults</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Package Manager */}
            {!isStaticNoBuild ? (
              <div className="min-w-0">
                <FieldLabelWithTooltip
                  htmlFor="cfg-package-manager"
                  label="Package manager"
                  tip={FIELD_TOOLTIPS.packageManager}
                />
                <div className="relative">
                  <select
                    id="cfg-package-manager"
                    value={values.packageManager}
                    disabled={disabled}
                    aria-invalid={Boolean(errors?.packageManager)}
                    aria-describedby={
                      errors?.packageManager ? 'cfg-packageManager-error' : undefined
                    }
                    onChange={(event) =>
                      onChange('packageManager', event.target.value)
                    }
                    className={SELECT_CLASSES}
                  >
                    {PACKAGE_MANAGER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                </div>
                {renderFieldError('packageManager')}
              </div>
            ) : null}

            {/* Root Directory */}
            <div className="min-w-0">
              <FieldLabelWithTooltip
                htmlFor="cfg-root-directory"
                label="Root directory"
                tip={FIELD_TOOLTIPS.rootDirectory}
              />
              <Input
                id="cfg-root-directory"
                type="text"
                value={values.rootDirectory}
                disabled={disabled}
                aria-invalid={Boolean(errors?.rootDirectory)}
                aria-describedby={
                  errors?.rootDirectory ? 'cfg-rootDirectory-error' : undefined
                }
                onChange={(event) =>
                  onChange('rootDirectory', event.target.value)
                }
                placeholder=". (project root)"
                className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
              />
              {renderFieldError('rootDirectory')}
            </div>

            {/* Install Command */}
            {!isStaticNoBuild ? (
              <div className="min-w-0 sm:col-span-2">
                <FieldLabelWithTooltip
                  htmlFor="cfg-install-command"
                  label="Install command"
                  tip={FIELD_TOOLTIPS.installCommand}
                />
                <Input
                  id="cfg-install-command"
                  type="text"
                  value={values.installCommand}
                  disabled={disabled}
                  aria-invalid={Boolean(errors?.installCommand)}
                  aria-describedby={
                    errors?.installCommand ? 'cfg-installCommand-error' : undefined
                  }
                  onChange={(event) =>
                    onChange('installCommand', event.target.value)
                  }
                  placeholder="e.g. npm install"
                  className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
                />
                {renderFieldError('installCommand')}
              </div>
            ) : null}

            {/* Build Command */}
            {!isStaticNoBuild ? (
              <div className="min-w-0 sm:col-span-2">
                <FieldLabelWithTooltip
                  htmlFor="cfg-build-command"
                  label="Build command"
                  tip={FIELD_TOOLTIPS.buildCommand}
                />
                <Input
                  id="cfg-build-command"
                  type="text"
                  value={values.buildCommand}
                  disabled={disabled}
                  aria-invalid={Boolean(errors?.buildCommand)}
                  aria-describedby={
                    errors?.buildCommand ? 'cfg-buildCommand-error' : undefined
                  }
                  onChange={(event) =>
                    onChange('buildCommand', event.target.value)
                  }
                  placeholder="e.g. npm run build"
                  className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
                />
                {renderFieldError('buildCommand')}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border bg-background/60 px-3.5 py-2.5 text-xs text-muted-foreground sm:col-span-2">
                Build, install, and start commands are not required for this
                static HTML/CSS/JS website.
              </div>
            )}

            {/* Start Command (hidden for static projects) */}
            {!isStatic ? (
              <div className="min-w-0 sm:col-span-2">
                <FieldLabelWithTooltip
                  htmlFor="cfg-start-command"
                  label="Start command"
                  tip={FIELD_TOOLTIPS.startCommand}
                />
                <Input
                  id="cfg-start-command"
                  type="text"
                  value={values.startCommand}
                  disabled={disabled}
                  aria-invalid={Boolean(errors?.startCommand)}
                  aria-describedby={
                    errors?.startCommand ? 'cfg-startCommand-error' : undefined
                  }
                  onChange={(event) =>
                    onChange('startCommand', event.target.value)
                  }
                  placeholder="e.g. npm start"
                  className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
                />
                {renderFieldError('startCommand')}
              </div>
            ) : null}

            {/* Output Directory */}
            <div className="min-w-0">
              <FieldLabelWithTooltip
                htmlFor="cfg-output-dir"
                label="Output directory"
                tip={FIELD_TOOLTIPS.outputDir}
              />
              <Input
                id="cfg-output-dir"
                type="text"
                value={values.outputDir}
                disabled={disabled}
                aria-invalid={Boolean(errors?.outputDir)}
                aria-describedby={
                  errors?.outputDir ? 'cfg-outputDir-error' : undefined
                }
                onChange={(event) => onChange('outputDir', event.target.value)}
                placeholder={isStaticNoBuild ? '.' : 'e.g. dist'}
                className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
              />
              {renderFieldError('outputDir')}
            </div>

            {/* Runtime Version */}
            {!isStaticNoBuild ? (
              <div className="min-w-0">
                <FieldLabelWithTooltip
                  htmlFor="cfg-runtime-version"
                  label="Runtime version"
                  tip={FIELD_TOOLTIPS.runtimeVersion}
                />
                <Input
                  id="cfg-runtime-version"
                  type="text"
                  value={values.runtimeVersion}
                  disabled={disabled}
                  aria-invalid={Boolean(errors?.runtimeVersion)}
                  aria-describedby={
                    errors?.runtimeVersion ? 'cfg-runtimeVersion-error' : undefined
                  }
                  onChange={(event) =>
                    onChange('runtimeVersion', event.target.value)
                  }
                  placeholder="e.g. 20.x"
                  className="h-11 bg-background/60 font-mono text-base md:h-9 md:text-xs"
                />
                {renderFieldError('runtimeVersion')}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

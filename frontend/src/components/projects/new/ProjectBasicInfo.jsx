import { AlertCircle, Globe, Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const VISIBILITY_OPTIONS = [
  {
    value: 'private',
    label: 'Private',
    recommended: true,
    icon: Lock,
    description: 'Only authorized users can access the repository.',
  },
  {
    value: 'public',
    label: 'Public',
    recommended: false,
    icon: Globe,
    description: 'Anyone on the internet can view the repository source code.',
  },
]

export const ProjectBasicInfo = ({
  register,
  errors,
  visibilityValue,
  onVisibilityChange,
  onNameManualEdit,
  disabled = false,
}) => {
  const nameError = errors?.name?.message
  const visibilityError = errors?.visibility?.message
  const nameRegistration = register('name', {
    onChange: () => onNameManualEdit?.(),
  })

  return (
    <div className="space-y-5">
      {/* Project Name */}
      <div className="space-y-1.5">
        <label
          htmlFor="new-project-name"
          className="block text-sm font-medium text-foreground"
        >
          Project name
        </label>
        <Input
          id="new-project-name"
          type="text"
          disabled={disabled}
          placeholder="e.g. student-portfolio"
          aria-invalid={Boolean(nameError)}
          aria-describedby={
            nameError ? 'new-project-name-error new-project-name-help' : 'new-project-name-help'
          }
          className="h-11 bg-background/60 text-base md:h-10 md:text-sm"
          {...nameRegistration}
        />
        <p id="new-project-name-help" className="text-xs text-muted-foreground">
          Used as the project and repository name. Letters, numbers, dots (.),
          underscores (_), and hyphens (-) only — no spaces.
        </p>
        {nameError ? (
          <p
            id="new-project-name-error"
            role="alert"
            className="flex items-start gap-1.5 text-xs font-medium text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{nameError}</span>
          </p>
        ) : null}
      </div>

      {/* Repository Visibility */}
      <fieldset
        className="space-y-2.5"
        disabled={disabled}
        aria-invalid={Boolean(visibilityError)}
        aria-describedby={visibilityError ? 'project-visibility-error' : undefined}
      >
        <legend className="text-sm font-medium text-foreground">
          Repository visibility
        </legend>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {VISIBILITY_OPTIONS.map((option) => {
            const Icon = option.icon
            const isSelected = visibilityValue === option.value
            const inputId = `project-visibility-${option.value}`

            return (
              <label
                key={option.value}
                htmlFor={inputId}
                className={cn(
                  'relative flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all',
                  isSelected
                    ? 'border-primary bg-accent/60 ring-1 ring-primary/20'
                    : 'border-border bg-card hover:border-violet-200 hover:bg-background/60',
                  disabled && 'cursor-not-allowed opacity-60'
                )}
              >
                <input
                  id={inputId}
                  type="radio"
                  value={option.value}
                  checked={isSelected}
                  aria-invalid={Boolean(visibilityError)}
                  onChange={() => onVisibilityChange?.(option.value)}
                  className="mt-0.5 size-4 shrink-0 accent-[#6d28d9]"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Icon
                      className={cn(
                        'size-3.5 shrink-0',
                        isSelected ? 'text-primary' : 'text-muted-foreground'
                      )}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium text-foreground">
                      {option.label}
                    </span>
                    {option.recommended ? (
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-primary ring-1 ring-violet-200">
                        Recommended
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {option.description}
                  </p>
                </div>
              </label>
            )
          })}
        </div>

        {visibilityValue === 'public' ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-800">
            Heads up: selecting <strong>Public</strong> means anyone can view the
            source code once a repository is created in a later step. Make sure no
            secrets or private files are inside your archive.
          </p>
        ) : null}

        {visibilityError ? (
          <p
            id="project-visibility-error"
            role="alert"
            className="flex items-start gap-1.5 text-xs font-medium text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{visibilityError}</span>
          </p>
        ) : null}
      </fieldset>
    </div>
  )
}

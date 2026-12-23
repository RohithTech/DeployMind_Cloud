import { AlertCircle, GitBranch, Globe, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'

const VISIBILITY_OPTIONS = [
  {
    value: 'private',
    label: 'Private',
    recommended: true,
    icon: Lock,
    description:
      'Only authorized users can access your GitHub repository.',
  },
  {
    value: 'public',
    label: 'Public',
    recommended: false,
    icon: Globe,
    description: 'Anyone can view your GitHub repository.',
  },
]

export const RepositorySettings = ({
  visibility,
  onVisibilityChange,
  publicAcknowledged,
  onPublicAcknowledgedChange,
  publicAckError,
  disabled = false,
}) => {
  return (
    <section
      aria-labelledby="repo-settings-heading"
      className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6"
    >
      <div className="mb-4">
        <h3
          id="repo-settings-heading"
          className="flex items-center gap-2 text-base font-semibold text-foreground"
        >
          <GitBranch className="size-4 text-primary" aria-hidden="true" />
          <span>Who can view your source code?</span>
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          DeployMind will save your project files in a GitHub repository so they
          can be published online.
        </p>
      </div>

      <fieldset className="space-y-3" disabled={disabled}>
        <legend className="sr-only">Who can view your source code?</legend>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {VISIBILITY_OPTIONS.map((option) => {
            const Icon = option.icon
            const isSelected = visibility === option.value
            const inputId = `repo-config-visibility-${option.value}`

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
                  name="repo-config-visibility"
                  value={option.value}
                  checked={isSelected}
                  onChange={() => onVisibilityChange(option.value)}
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

        {visibility === 'public' ? (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
            <label
              htmlFor="public-visibility-ack"
              className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-amber-900"
            >
              <input
                id="public-visibility-ack"
                type="checkbox"
                checked={publicAcknowledged}
                disabled={disabled}
                aria-invalid={Boolean(publicAckError)}
                aria-describedby={
                  publicAckError ? 'public-visibility-ack-error' : undefined
                }
                onChange={(event) =>
                  onPublicAcknowledgedChange(event.target.checked)
                }
                className="mt-0.5 size-4 shrink-0 accent-[#6d28d9]"
              />
              <span>
                I understand that this repository will be{' '}
                <strong>public</strong> and anyone on GitHub can view the
                uploaded source code.
              </span>
            </label>

            {publicAckError ? (
              <p
                id="public-visibility-ack-error"
                role="alert"
                className="flex items-start gap-1.5 text-xs font-medium text-destructive"
              >
                <AlertCircle
                  className="mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{publicAckError}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          Repository visibility does not control who can visit your published
          website.
        </p>
      </fieldset>
    </section>
  )
}

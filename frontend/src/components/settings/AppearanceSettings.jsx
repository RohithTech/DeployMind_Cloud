import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/lib/utils'

const PREVIEW_OPTIONS = [
  {
    value: 'light',
    label: 'Light',
    description: 'Clean bright workspace',
    icon: Sun,
  },
  {
    value: 'dark',
    label: 'Dark',
    description: 'Low-glare dark workspace',
    icon: Moon,
  },
  {
    value: 'system',
    label: 'System',
    description: 'Match your device setting',
    icon: Monitor,
  },
]

const MiniDashboardPreview = ({ variant }) => {
  if (variant === 'system') {
    return (
      <div
        aria-hidden="true"
        className="relative flex h-24 w-full overflow-hidden rounded-lg border border-border"
      >
        {/* Left half: Light preview */}
        <div className="flex h-full w-1/2 bg-[#f8fafc]">
          <div className="h-full w-6 border-r border-slate-200 bg-white" />
          <div className="flex flex-1 flex-col gap-1.5 p-2">
            <div className="h-2.5 w-full rounded bg-white ring-1 ring-slate-200" />
            <div className="grid flex-1 grid-cols-1 gap-1.5">
              <div className="rounded bg-white ring-1 ring-slate-200" />
              <div className="rounded bg-white ring-1 ring-slate-200" />
            </div>
          </div>
        </div>
        {/* Right half: Dark preview */}
        <div className="flex h-full w-1/2 bg-[#09090b]">
          <div className="flex flex-1 flex-col gap-1.5 p-2">
            <div className="h-2.5 w-full rounded bg-[#14161b] ring-1 ring-[#272b33]" />
            <div className="grid flex-1 grid-cols-1 gap-1.5">
              <div className="rounded bg-[#14161b] ring-1 ring-[#272b33]" />
              <div className="rounded bg-[#14161b] ring-1 ring-[#272b33]" />
            </div>
          </div>
          <div className="h-full w-6 border-l border-[#272b33] bg-[#0f1014]" />
        </div>
      </div>
    )
  }

  const isDark = variant === 'dark'

  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex h-24 w-full overflow-hidden rounded-lg border',
        isDark
          ? 'border-[#272b33] bg-[#09090b]'
          : 'border-slate-200 bg-[#f8fafc]'
      )}
    >
      {/* Miniature sidebar */}
      <div
        className={cn(
          'flex h-full w-9 shrink-0 flex-col gap-1.5 border-r p-1.5',
          isDark
            ? 'border-[#1f232b] bg-[#0f1014]'
            : 'border-slate-200 bg-white'
        )}
      >
        <div
          className={cn(
            'h-2 w-full rounded',
            isDark ? 'bg-[#3b82f6]/35' : 'bg-[#2563eb]/20'
          )}
        />
        <div
          className={cn(
            'h-1.5 w-4/5 rounded',
            isDark ? 'bg-white/20' : 'bg-slate-300'
          )}
        />
        <div
          className={cn(
            'h-1.5 w-3/4 rounded',
            isDark ? 'bg-white/15' : 'bg-slate-200'
          )}
        />
        <div
          className={cn(
            'h-1.5 w-4/5 rounded',
            isDark ? 'bg-white/15' : 'bg-slate-200'
          )}
        />
      </div>

      {/* Miniature navbar + content cards */}
      <div className="flex flex-1 flex-col gap-2 p-2">
        <div
          className={cn(
            'flex h-3.5 items-center justify-between rounded px-1.5',
            isDark
              ? 'bg-[#0f1014] ring-1 ring-[#272b33]'
              : 'bg-white ring-1 ring-slate-200'
          )}
        >
          <div
            className={cn(
              'h-1.5 w-10 rounded',
              isDark ? 'bg-zinc-600' : 'bg-slate-300'
            )}
          />
          <div
            className={cn(
              'size-1.5 rounded-full',
              isDark ? 'bg-[#3b82f6]' : 'bg-[#2563eb]'
            )}
          />
        </div>

        <div className="grid flex-1 grid-cols-2 gap-1.5">
          <div
            className={cn(
              'rounded p-1.5',
              isDark
                ? 'bg-[#14161b] ring-1 ring-[#272b33]'
                : 'bg-white ring-1 ring-slate-200'
            )}
          >
            <div
              className={cn(
                'h-1.5 w-8 rounded',
                isDark ? 'bg-zinc-600' : 'bg-slate-300'
              )}
            />
            <div
              className={cn(
                'mt-1.5 h-1 w-full rounded',
                isDark ? 'bg-zinc-700' : 'bg-slate-200'
              )}
            />
          </div>
          <div
            className={cn(
              'rounded p-1.5',
              isDark
                ? 'bg-[#14161b] ring-1 ring-[#272b33]'
                : 'bg-white ring-1 ring-slate-200'
            )}
          >
            <div
              className={cn(
                'h-1.5 w-6 rounded',
                isDark ? 'bg-zinc-600' : 'bg-slate-300'
              )}
            />
            <div
              className={cn(
                'mt-1.5 h-1 w-4/5 rounded',
                isDark ? 'bg-zinc-700' : 'bg-slate-200'
              )}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

export const AppearanceSettings = () => {
  const { theme, resolvedTheme, setTheme } = useTheme()

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Appearance</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose how DeployMind looks on your device.
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label="Theme preference"
        className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-3"
      >
        {PREVIEW_OPTIONS.map((option) => {
          const Icon = option.icon
          const isSelected = theme === option.value

          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setTheme(option.value)}
              className={cn(
                'group flex flex-col gap-3 rounded-xl border p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isSelected
                  ? 'border-primary bg-accent/50 ring-1 ring-primary'
                  : 'border-border bg-background/50 hover:border-primary/50'
              )}
            >
              <MiniDashboardPreview variant={option.value} />

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Icon
                      className={cn(
                        'size-4 shrink-0',
                        isSelected ? 'text-primary' : 'text-muted-foreground'
                      )}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium text-foreground">
                      {option.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {option.description}
                  </p>
                </div>

                {isSelected ? (
                  <span
                    aria-hidden="true"
                    className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  >
                    <Check className="size-3" />
                  </span>
                ) : null}
              </div>
            </button>
          )
        })}
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        Changes apply immediately and are saved on this browser. Currently using{' '}
        <span className="font-medium text-foreground">{resolvedTheme}</span>{' '}
        mode.
      </p>
    </div>
  )
}

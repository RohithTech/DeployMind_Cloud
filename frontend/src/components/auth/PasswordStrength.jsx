import { Check, Circle } from 'lucide-react'
import { evaluatePasswordRules } from '@/validations/auth.schema'
import { cn } from '@/lib/utils'

const STRENGTH_META = {
  1: { label: 'Weak', barClass: 'bg-red-500', textClass: 'text-red-300' },
  2: { label: 'Fair', barClass: 'bg-amber-500', textClass: 'text-amber-300' },
  3: { label: 'Good', barClass: 'bg-blue-500', textClass: 'text-blue-300' },
  4: { label: 'Strong', barClass: 'bg-emerald-500', textClass: 'text-emerald-300' },
}

export const PasswordStrength = ({ password = '', id, appearance = 'auth' }) => {
  if (!password) return null

  const rules = evaluatePasswordRules(password)
  const level = Math.max(1, rules.score)
  const meta = STRENGTH_META[level]
  const strengthTextClass =
    appearance === 'light'
      ? {
          1: 'text-red-700',
          2: 'text-amber-800',
          3: 'text-blue-700',
          4: 'text-emerald-700',
        }[level]
      : meta.textClass

  const requirements = [
    {
      key: 'length',
      label: rules.withinMaxBytes ? '12+ chars' : 'Max 72 bytes',
      met: rules.meetsMinLength && rules.withinMaxBytes,
    },
    {
      key: 'complexity',
      label: '3+ types or passphrase',
      met: rules.meetsComplexity,
    },
    {
      key: 'variety',
      label: 'Varied, not common',
      met: rules.hasEnoughVariety && !rules.isCommon && !rules.isBlank,
    },
  ]

  return (
    <div id={id} aria-live="polite" className="space-y-1.5 pt-1">
      <div className="flex items-center justify-between gap-2">
        <div
          className="grid flex-1 grid-cols-4 gap-1.5"
          role="progressbar"
          aria-label="Password strength"
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={level}
          aria-valuetext={meta.label}
        >
          {[1, 2, 3, 4].map((segment) => (
            <span
              key={segment}
              className={cn(
                'h-1.5 rounded-full transition-colors duration-200',
                segment <= level
                  ? meta.barClass
                  : appearance === 'light'
                    ? 'bg-secondary'
                    : 'bg-white/15'
              )}
            />
          ))}
        </div>
        <span className={cn('min-w-[44px] text-right text-xs font-medium', strengthTextClass)}>
          {meta.label}
        </span>
      </div>

      <ul
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-1 text-xs',
          appearance === 'light' ? 'text-muted-foreground' : 'text-slate-300/85'
        )}
      >
        {requirements.map((req) => (
          <li key={req.key} className="inline-flex items-center gap-1">
            <span className="sr-only">{req.met ? 'Met: ' : 'Not met: '}</span>
            {req.met ? (
              <Check
                className={cn(
                  'size-3 shrink-0',
                  appearance === 'light' ? 'text-emerald-700' : 'text-emerald-400'
                )}
                aria-hidden="true"
              />
            ) : (
              <Circle
                className={cn(
                  'size-2.5 shrink-0',
                  appearance === 'light'
                    ? 'text-muted-foreground'
                    : 'text-slate-400/70'
                )}
                aria-hidden="true"
              />
            )}
            <span
              className={
                req.met
                  ? appearance === 'light'
                    ? 'text-emerald-700'
                    : 'text-emerald-200'
                  : appearance === 'light'
                    ? 'text-muted-foreground'
                    : 'text-slate-300/80'
              }
            >
              {req.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

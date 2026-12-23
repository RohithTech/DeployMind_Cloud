import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

const STEPS = [
  { id: 'upload', label: 'Upload' },
  { id: 'review', label: 'Review' },
  { id: 'configure', label: 'Configure' },
  { id: 'publish', label: 'Publish' },
]

export const ProjectStepper = ({
  currentStep = 0,
  completedSteps = [],
}) => {
  const completedSet = new Set(completedSteps)

  return (
    <nav
      aria-label="Project setup progress"
      className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-6 sm:py-4"
    >
      <ol className="flex items-center justify-between gap-1.5 sm:gap-2">
        {STEPS.map((step, index) => {
          const isCompleted = completedSet.has(index)
          const isCurrent = index === currentStep && !isCompleted
          const isLast = index === STEPS.length - 1

          return (
            <li
              key={step.id}
              aria-current={isCurrent ? 'step' : undefined}
              className={cn(
                'flex items-center',
                !isLast && 'flex-1'
              )}
            >
              <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
                <span
                  className={cn(
                    'flex size-8 items-center justify-center rounded-full border text-xs font-semibold tabular-nums transition-colors sm:size-9 sm:text-sm',
                    isCompleted
                      ? 'border-success bg-success text-success-foreground'
                      : isCurrent
                        ? 'border-primary bg-primary text-primary-foreground shadow-[0_0_0_3px_rgba(109,40,217,0.14)]'
                        : 'border-border bg-secondary text-muted-foreground'
                  )}
                >
                  {isCompleted ? (
                    <Check
                      className="size-4"
                      strokeWidth={2.5}
                      aria-hidden="true"
                    />
                  ) : (
                    <span aria-hidden="true">{index + 1}</span>
                  )}
                </span>

                <div className="hidden flex-col sm:flex">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Step {index + 1}
                  </span>
                  <span
                    className={cn(
                      'text-sm font-medium leading-tight',
                      isCurrent || isCompleted
                        ? 'text-foreground'
                        : 'text-muted-foreground'
                    )}
                  >
                    {step.label}
                  </span>
                </div>

                <span
                  className={cn(
                    'sr-only sm:hidden',
                    isCurrent && 'not-sr-only text-xs font-semibold text-foreground'
                  )}
                >
                  Step {index + 1}: {step.label}
                </span>
              </div>

              {!isLast ? (
                <div
                  aria-hidden="true"
                  className={cn(
                    'mx-2 h-0.5 flex-1 rounded-full sm:mx-4',
                    isCompleted ? 'bg-success' : 'bg-border'
                  )}
                />
              ) : null}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

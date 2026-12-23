import { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Eye, EyeOff, LockKeyhole } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export const PasswordInput = ({
  id,
  className,
  disabled = false,
  appearance = 'auth',
  ...props
}) => {
  const [visible, setVisible] = useState(false)
  const prefersReducedMotion = useReducedMotion()
  const isLight = appearance === 'light'

  return (
    <div className="relative">
      <LockKeyhole
        className={cn(
          'pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2',
          isLight ? 'text-muted-foreground' : 'text-slate-300/80'
        )}
        aria-hidden="true"
      />
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={cn(
          isLight
            ? 'h-11 rounded-xl border border-input bg-white pr-12 pl-11 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm'
            : 'dm-auth-input h-12 rounded-xl border pr-12 pl-11 text-base placeholder:text-sm sm:placeholder:text-[15px] md:text-base',
          className
        )}
        {...props}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className={cn(
          'absolute top-1/2 right-1 flex -translate-y-1/2 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50',
          isLight
            ? 'size-11 text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-ring'
            : 'size-11 text-slate-300/85 hover:bg-white/10 hover:text-white focus-visible:ring-violet-400 sm:size-9'
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={visible ? 'eye-off' : 'eye'}
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.85 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.14 }}
            className="inline-flex items-center justify-center"
          >
            {visible ? (
              <EyeOff className="size-[18px]" aria-hidden="true" />
            ) : (
              <Eye className="size-[18px]" aria-hidden="true" />
            )}
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  )
}

import { motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils'

export const AuthCard = ({ children, className }) => {
  const prefersReducedMotion = useReducedMotion()

  return (
    <motion.section
      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.3, ease: [0.22, 1, 0.36, 1] }
      }
      className={cn(
        'dm-auth-glass w-full max-w-[440px] rounded-[24px] p-6 sm:p-9 md:p-10',
        className
      )}
    >
      <div className="relative z-10">{children}</div>
    </motion.section>
  )
}

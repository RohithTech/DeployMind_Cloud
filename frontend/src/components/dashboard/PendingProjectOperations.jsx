import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useStagedOperations } from '@/hooks/useStagedUploads'

export const PendingProjectOperations = () => {
  const prefersReducedMotion = useReducedMotion()
  const { data, isLoading } = useStagedOperations({ limit: 20 })

  const activeCount = (data?.operations || []).filter((op) =>
    [
      'uploaded',
      'analysis_queued',
      'analyzing',
      'ready',
      'repository_queued',
      'consuming',
      'analysis_failed',
      'retryable_failed',
    ].includes(op.status)
  ).length

  if (isLoading || activeCount === 0) {
    return null
  }

  return (
    <motion.section
      initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.18 }}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">
            {activeCount} {activeCount === 1 ? 'operation' : 'operations'} in progress
          </p>
          <p className="text-xs text-muted-foreground">
            Track background analysis and project creation in Deployments.
          </p>
        </div>
      </div>

      <Button size="sm" variant="secondary" asChild>
        <Link to="/deployments">
          View Deployments
          <ArrowRight className="ml-1.5 size-3.5" aria-hidden="true" />
        </Link>
      </Button>
    </motion.section>
  )
}

import {
  AlertTriangle,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Displays persistent, sanitized sourceUpdate recovery status from the backend.
 * Triggered strictly from authoritative GET /api/projects/:id state.
 * Never persists recovery state in browser storage or URL parameters.
 */
export const VersionRecoveryBanner = ({
  sourceUpdate,
  isReconciling = false,
  isCheckingStatus = false,
  onCompleteSave,
  onCheckStatus,
}) => {
  if (!sourceUpdate || typeof sourceUpdate !== 'object') return null

  const {
    status = 'idle',
    isBusy = false,
    requiresRecovery = false,
    canReconcile = false,
    isUncertain = false,
  } = sourceUpdate

  if (status === 'idle' || status === 'failed') {
    if (!requiresRecovery && !isBusy) return null
  }

  // STATE 1 – Processing
  if (isBusy || status === 'processing') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-sm text-blue-950"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <Loader2
            className="mt-0.5 size-4 shrink-0 animate-spin text-blue-600"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="font-medium">Updating your project</p>
            <p className="mt-0.5 text-xs leading-relaxed text-blue-900/85">
              Your new version is being saved.
            </p>
          </div>
        </div>

        {typeof onCheckStatus === 'function' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isCheckingStatus}
            onClick={onCheckStatus}
            className="min-h-9 shrink-0 gap-1.5 border-blue-300 bg-white text-blue-950 hover:bg-blue-100"
          >
            <RefreshCw
              className={`size-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Check Status Again</span>
          </Button>
        ) : null}
      </div>
    )
  }

  // STATE 2 – Recovery required (can reconcile pending commit)
  if (requiresRecovery && canReconcile) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="font-medium">Your version update is incomplete</p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-900/85">
              Complete the pending update before uploading another version or
              publishing your website.
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          disabled={isReconciling}
          onClick={onCompleteSave}
          className="min-h-9 shrink-0 gap-1.5"
        >
          {isReconciling ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden="true" />
          )}
          <span>Complete Version Save</span>
        </Button>
      </div>
    )
  }

  // STATE 3 – Uncertain outcome (no pending commit to reconcile directly)
  if (requiresRecovery || isUncertain || status === 'uncertain') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-amber-700"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="font-medium">
              We couldn&apos;t confirm your update
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-900/85">
              Check the latest update status before trying again.
            </p>
          </div>
        </div>

        {typeof onCheckStatus === 'function' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isCheckingStatus}
            onClick={onCheckStatus}
            className="min-h-9 shrink-0 gap-1.5 border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
          >
            <RefreshCw
              className={`size-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Check Update Status</span>
          </Button>
        ) : null}
      </div>
    )
  }

  return null
}

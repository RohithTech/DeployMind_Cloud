import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/button'

export const AuthLoader = ({
  state = 'loading', // 'loading' | 'unavailable'
  message = 'Restoring your session...',
  errorMessage,
  onRetry,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-dvh w-full flex-col items-center justify-center bg-[#050918] px-4 text-center text-white"
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900/75 p-8 shadow-xl backdrop-blur-xl">
        <div className="mb-6 flex justify-center">
          <BrandLogo asLink={false} size="lg" />
        </div>

        {state === 'unavailable' ? (
          <div className="space-y-4">
            <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-amber-300/30 bg-amber-500/15 text-amber-300">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-white">
                Connection unavailable
              </h1>
              <p className="text-sm leading-relaxed text-slate-300">
                {errorMessage ||
                  'Unable to reach the authentication server. Please check your connection and try again.'}
              </p>
            </div>
            {onRetry ? (
              <Button
                type="button"
                onClick={onRetry}
                className="h-11 w-full rounded-xl bg-primary font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <Loader2
              className="size-6 animate-spin text-violet-400 motion-reduce:animate-none"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-slate-200">{message}</p>
          </div>
        )}
      </div>
    </div>
  )
}

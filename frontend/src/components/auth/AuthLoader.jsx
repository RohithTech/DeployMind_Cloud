import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfinityLoop } from '@/components/ui/infinity-loop'

const DeployMindLoaderBrand = () => (
  <div className="inline-flex items-center gap-3 select-none">
    <svg
      viewBox="0 0 36 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="h-8 w-10 shrink-0"
    >
      <path
        d="M9.75 22.5H26.4c3.6 0 6.5-2.72 6.5-6.08 0-3.03-2.37-5.54-5.44-6-1.08-3.8-4.7-6.58-9.01-6.58-4.53 0-8.3 3.07-9.18 7.16-3.16.43-5.6 2.98-5.6 6.08 0 3.38 2.9 5.42 6.08 5.42Z"
        stroke="#38BDF8"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m14.2 13.8-2.6 2.4 2.6 2.4m7.6-4.8 2.6 2.4-2.6 2.4m-2.7-6.2-2.2 7.6"
        stroke="#38BDF8"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span className="text-[26px] font-bold leading-none tracking-[-0.02em] text-white">
      DeployMind
    </span>
  </div>
)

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
      style={{
        backgroundColor: '#080F1C',
        backgroundImage:
          'radial-gradient(58% 52% at 50% 45%, rgba(22, 45, 78, 0.55) 0%, rgba(13, 27, 46, 0.24) 48%, rgba(8, 15, 28, 0) 80%)',
      }}
      className="flex min-h-dvh w-full flex-col items-center justify-center overflow-x-clip px-6 py-10 text-center text-white"
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <DeployMindLoaderBrand />

        {state === 'unavailable' ? (
          <div className="flex w-full flex-col items-center gap-4">
            <div className="flex size-11 items-center justify-center rounded-xl border border-amber-300/30 bg-amber-500/15 text-amber-300">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-white">
                Connection unavailable
              </h1>
              <p className="text-sm leading-relaxed text-[#94A3B8]">
                {errorMessage ||
                  'Unable to reach the authentication server. Please check your connection and try again.'}
              </p>
            </div>
            {onRetry ? (
              <Button
                type="button"
                onClick={onRetry}
                className="h-11 w-full rounded-lg border-0 bg-[#2563EB] font-semibold text-white transition-colors hover:bg-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <InfinityLoop
              className="size-[72px] text-[#38BDF8]"
              style={{ '--duration': '2s' }}
              aria-hidden="true"
            />
            <p className="text-sm font-medium tracking-[0.01em] text-[#94A3B8]">
              {message}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

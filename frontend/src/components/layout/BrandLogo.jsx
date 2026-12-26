import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

const BrandMark = ({ className }) => (
  <svg
    viewBox="0 0 36 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={cn('h-7 w-9 shrink-0', className)}
  >
    <path
      d="M9.75 22.5H26.4c3.6 0 6.5-2.72 6.5-6.08 0-3.03-2.37-5.54-5.44-6-1.08-3.8-4.7-6.58-9.01-6.58-4.53 0-8.3 3.07-9.18 7.16-3.16.43-5.6 2.98-5.6 6.08 0 3.38 2.9 5.42 6.08 5.42Z"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="m14.2 13.8-2.6 2.4 2.6 2.4m7.6-4.8 2.6 2.4-2.6 2.4m-2.7-6.2-2.2 7.6"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const BrandLogo = ({
  collapsed = false,
  onNavigate,
  asLink = true,
  size = 'default',
  tone = 'auto', // 'auto' | 'light'
  className,
}) => {
  const isLarge = size === 'lg'
  const isLightForced = tone === 'light'

  const content = (
    <>
      <BrandMark
        className={cn(
          isLarge ? 'h-8 w-10' : 'h-7 w-9',
          isLightForced ? 'text-[#38BDF8]' : 'text-brand-cyan'
        )}
      />
      {collapsed ? (
        <span className="sr-only">DeployMind</span>
      ) : (
        <span
          className={cn(
            'truncate font-bold leading-none tracking-[-0.02em]',
            isLightForced ? 'text-white' : 'text-foreground',
            isLarge ? 'text-[23px]' : 'text-[20px]'
          )}
        >
          DeployMind
        </span>
      )}
    </>
  )

  const sharedClasses = cn(
    'inline-flex items-center gap-2.5 rounded-lg',
    collapsed && 'justify-center',
    className
  )

  if (!asLink) {
    return <div className={sharedClasses}>{content}</div>
  }

  return (
    <Link
      to="/dashboard"
      onClick={onNavigate}
      aria-label="DeployMind — Go to dashboard"
      className={cn(
        sharedClasses,
        'transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring'
      )}
    >
      {content}
    </Link>
  )
}

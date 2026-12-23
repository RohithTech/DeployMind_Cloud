import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

const BrandMark = ({ className }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={cn('size-8 shrink-0', className)}
  >
    <path
      d="M9.5 23.5H23a5.5 5.5 0 0 0 .9-10.92A7 7 0 0 0 10.4 10.2a5.2 5.2 0 0 0-.9 13.3Z"
      fill="currentColor"
    />
    <path
      d="m13.5 14.75-2.75 2.5 2.75 2.5m5-5 2.75 2.5-2.75 2.5m-1.6-6-1.8 7"
      stroke="var(--sidebar)"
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
  className,
}) => {
  const isLarge = size === 'lg'

  const content = (
    <>
      <BrandMark className={cn(isLarge ? 'size-9' : 'size-8', 'text-white')} />
      {collapsed ? (
        <span className="sr-only">DeployMind</span>
      ) : (
        <span
          className={cn(
            'truncate font-bold leading-none tracking-tight text-white',
            isLarge ? 'text-[23px]' : 'text-[21px]'
          )}
        >
          DeployMind
        </span>
      )}
    </>
  )

  const sharedClasses = cn(
    'inline-flex items-center gap-2.5 rounded-lg text-white',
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

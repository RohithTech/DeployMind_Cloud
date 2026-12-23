import { CodeXml } from 'lucide-react'
import { cn } from '@/lib/utils'

const Html5Logo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#E34F26" d="M3 2l1.6 18.2L12 22l7.4-1.8L21 2H3z" />
    <path fill="#EF652A" d="M12 3.5v16.9l6-1.5 1.3-15.4H12z" />
    <path
      fill="#FFFFFF"
      d="M12 8.2H8.5l-.2-2.2H12V3.8H5.8l.6 6.6H12V8.2zm0 5.9h-.1l-2.5-.7-.2-1.8H7l.3 3.5 4.7 1.3h.1v-2.3zm0-5.9v2.2h3.1l-.3 3-2.8.8v2.3l4.7-1.3.7-7H12zm0-4.4v2.2h5.9l.2-2.2H12z"
    />
  </svg>
)

const ReactLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="2.2" fill="#06B6D4" />
    <ellipse cx="12" cy="12" rx="9.5" ry="3.8" stroke="#06B6D4" strokeWidth="1.6" />
    <ellipse
      cx="12"
      cy="12"
      rx="9.5"
      ry="3.8"
      transform="rotate(60 12 12)"
      stroke="#06B6D4"
      strokeWidth="1.6"
    />
    <ellipse
      cx="12"
      cy="12"
      rx="9.5"
      ry="3.8"
      transform="rotate(120 12 12)"
      stroke="#06B6D4"
      strokeWidth="1.6"
    />
  </svg>
)

const ViteLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#646CFF" d="M21.2 4.1L12.5 19.6c-.2.4-.8.4-1 0L2.8 4.1c-.2-.4.1-.9.6-.8l8.6 1.5c.1 0 .2 0 .3 0l8.3-1.5c.5-.1.8.4.6.8z" />
    <path fill="#FFD62E" d="M16.1 2.2l-5.8 1.1c-.2 0-.3.2-.3.4l-.3 5.5c0 .2.2.4.4.3l1.6-.4c.2 0 .4.1.3.3l-.5 2.4c0 .2.2.4.4.3l1-.3c.2-.1.4.1.3.3l-.8 3.6c-.1.2.2.4.4.2l4.7-9.2c.1-.2-.1-.5-.3-.4l-1.7.3c-.2 0-.4-.1-.3-.4l1.1-3.6c.1-.2-.1-.4-.2-.4z" />
  </svg>
)

const VueLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#41B883" d="M2 4h4l6 10.4L18 4h4L12 21 2 4z" />
    <path fill="#35495E" d="M6 4h4l2 3.5L14 4h4l-6 10.4L6 4z" />
  </svg>
)

const AngularLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#DD0031" d="M12 2L3 5.2l1.4 11.7L12 22l7.6-5.1L21 5.2 12 2z" />
    <path fill="#FFFFFF" d="M12 4.6l-5.5 12h2l1.1-2.8h4.8l1.1 2.8h2L12 4.6zm1.6 7.5h-3.2L12 8.2l1.6 3.9z" />
  </svg>
)

const NextJsLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="#0F172A" />
    <path
      fill="#FFFFFF"
      d="M8.8 16.2V7.8h1.5l5.4 7.7V7.8H17v8.4h-1.4l-5.4-7.6v7.6H8.8z"
    />
  </svg>
)

const NuxtLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#00DC82" d="M13.5 19H21a1 1 0 0 0 .87-1.5L15.4 6.2a1 1 0 0 0-1.74 0l-1.9 3.3 2.75 4.8L13.5 19z" />
    <path fill="#00C16A" d="M3 19h10.5l-4.6-8.1a1 1 0 0 0-1.74 0L2.13 17.5A1 1 0 0 0 3 19z" />
  </svg>
)

const SvelteLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#FF3E00"
      d="M19.3 5.2a5 5 0 0 0-6.8-1.4L7.7 6.8a4.6 4.6 0 0 0-1.9 5.3c.2.5.4.9.8 1.3a4.6 4.6 0 0 0-1.9 5.4 5 5 0 0 0 6.8 1.4l4.8-3a4.6 4.6 0 0 0 1.9-5.3c-.2-.5-.4-.9-.8-1.3a4.6 4.6 0 0 0 1.9-5.4z"
    />
    <path
      fill="#FFFFFF"
      d="M10.4 17.8a2.3 2.3 0 0 1-2.6-.9 2.1 2.1 0 0 1 .7-2.9l4.8-3a2 2 0 0 1 1.6-.2l.3.1-4.8 3a.7.7 0 0 0 .7 1.2l4.8-3a2.3 2.3 0 0 1-2.2 4l-3.3 1.7z"
    />
  </svg>
)

const AstroLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#0F172A" d="M12 2L6 17h3.2l2.8-7.5L14.8 17H18L12 2z" />
    <path fill="#FF5D01" d="M9.6 17.5c.3 2.2 1.2 3.8 2.4 4.5 1.2-.7 2.1-2.3 2.4-4.5H9.6z" />
  </svg>
)

const NodeJsLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#339933" d="M12 2L3 7v10l9 5 9-5V7l-9-5z" />
    <text x="12" y="15" textAnchor="middle" fontSize="7" fontWeight="700" fill="#FFFFFF">
      JS
    </text>
  </svg>
)

const NestJsLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" fill="#E0234E" />
    <path
      fill="#FFFFFF"
      d="M8 16.5V7.5h1.8l4.4 6V7.5H16v9h-1.8l-4.4-6v6H8z"
    />
  </svg>
)

const PythonLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path fill="#3776AB" d="M11.9 3C8 3 8.2 4.7 8.2 4.7V7h3.9v.8H6.5S4 7.5 4 11.4s2.2 3.8 2.2 3.8h1.3v-2s-.1-2.2 2.2-2.2h3.8s2.1 0 2.1-2V5s.3-2-3.7-2zM9.8 4.4a.7.7 0 1 1 0 1.4.7.7 0 0 1 0-1.4z" />
    <path fill="#FFD43B" d="M12.1 21c3.9 0 3.7-1.7 3.7-1.7V17h-3.9v-.8h5.6s2.5.3 2.5-3.6-2.2-3.8-2.2-3.8h-1.3v2s.1 2.2-2.2 2.2h-3.8s-2.1 0-2.1 2v4s-.3 2 3.7 2zm2.1-1.4a.7.7 0 1 1 0-1.4.7.7 0 0 1 0 1.4z" />
  </svg>
)

const DjangoLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" fill="#092E20" />
    <text x="12" y="15.5" textAnchor="middle" fontSize="9" fontWeight="700" fill="#FFFFFF">
      dj
    </text>
  </svg>
)

const FastApiLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" fill="#009688" />
    <path fill="#FFFFFF" d="M12.8 5.5L7.5 13h4l-.3 5.5L16.5 11h-4l.3-5.5z" />
  </svg>
)

const SpringLogo = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#6DB33F"
      d="M19.8 4.2c-4.2-.8-10.3.3-13.7 4.4C3.3 12 3.5 17 5.5 19.3l-.9.9 1.4 1.4 1-1c2.5 1.3 6.8 1.5 10-1.7 3.7-3.7 3.8-10.2 2.8-14.7z"
    />
    <path fill="#FFFFFF" d="M8.5 16.5c2.2-3 5.5-5.6 8.3-7.1-1.9 2.4-4.7 5.2-7.3 7.8-.4-.2-.8-.4-1-.7z" />
  </svg>
)

const GenericDarkLogo = ({ label, className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" fill="#1E293B" />
    <text x="12" y="15.2" textAnchor="middle" fontSize="8" fontWeight="700" fill="#FFFFFF">
      {label}
    </text>
  </svg>
)

const TECHNOLOGY_MAP = [
  { match: (n) => n === 'html/css/js' || n.includes('html'), component: Html5Logo, bg: 'bg-orange-50 border-orange-100' },
  { match: (n) => n.includes('react'), component: ReactLogo, bg: 'bg-cyan-50 border-cyan-100' },
  { match: (n) => n.includes('vue'), component: VueLogo, bg: 'bg-emerald-50 border-emerald-100' },
  { match: (n) => n.includes('vite'), component: ViteLogo, bg: 'bg-violet-50 border-violet-100' },
  { match: (n) => n.includes('angular'), component: AngularLogo, bg: 'bg-red-50 border-red-100' },
  { match: (n) => n.includes('next'), component: NextJsLogo, bg: 'bg-slate-100 border-slate-200' },
  { match: (n) => n.includes('nuxt'), component: NuxtLogo, bg: 'bg-emerald-50 border-emerald-100' },
  { match: (n) => n.includes('svelte'), component: SvelteLogo, bg: 'bg-orange-50 border-orange-100' },
  { match: (n) => n.includes('astro'), component: AstroLogo, bg: 'bg-orange-50 border-orange-100' },
  { match: (n) => n.includes('nest'), component: NestJsLogo, bg: 'bg-rose-50 border-rose-100' },
  { match: (n) => n.includes('express'), component: (props) => <GenericDarkLogo label="ex" {...props} />, bg: 'bg-slate-100 border-slate-200' },
  { match: (n) => n.includes('fastify'), component: (props) => <GenericDarkLogo label="fa" {...props} />, bg: 'bg-slate-100 border-slate-200' },
  { match: (n) => n.includes('node'), component: NodeJsLogo, bg: 'bg-emerald-50 border-emerald-100' },
  { match: (n) => n.includes('django'), component: DjangoLogo, bg: 'bg-emerald-50 border-emerald-100' },
  { match: (n) => n.includes('fastapi'), component: FastApiLogo, bg: 'bg-teal-50 border-teal-100' },
  { match: (n) => n.includes('flask'), component: (props) => <GenericDarkLogo label="fl" {...props} />, bg: 'bg-slate-100 border-slate-200' },
  { match: (n) => n.includes('python'), component: PythonLogo, bg: 'bg-sky-50 border-sky-100' },
  { match: (n) => n.includes('spring'), component: SpringLogo, bg: 'bg-lime-50 border-lime-100' },
]

const resolveTechnology = (framework) => {
  const normalized = typeof framework === 'string' ? framework.trim().toLowerCase() : ''
  if (!normalized) {
    return { component: null, bg: 'bg-secondary border-border' }
  }
  const found = TECHNOLOGY_MAP.find((entry) => entry.match(normalized))
  return found || { component: null, bg: 'bg-accent border-violet-100' }
}

/**
 * Reusable brand technology icon.
 * - variant="avatar": 40px rounded-[10px] icon box for project rows/cards/headers
 * - variant="inline": compact 16px brand mark beside technology name
 */
export const TechnologyIcon = ({
  framework,
  variant = 'avatar',
  className,
  iconClassName,
}) => {
  const { component: BrandSvg, bg } = resolveTechnology(framework)

  if (variant === 'inline') {
    if (!BrandSvg) {
      return (
        <CodeXml
          aria-hidden="true"
          className={cn('size-4 shrink-0 text-muted-foreground', iconClassName, className)}
        />
      )
    }
    return <BrandSvg className={cn('size-4 shrink-0', iconClassName, className)} />
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-[10px] border',
        bg,
        className
      )}
    >
      {BrandSvg ? (
        <BrandSvg className={cn('size-5', iconClassName)} />
      ) : (
        <CodeXml className={cn('size-5 text-muted-foreground', iconClassName)} />
      )}
    </div>
  )
}

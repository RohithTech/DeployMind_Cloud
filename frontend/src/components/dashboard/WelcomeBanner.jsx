import { FolderKanban } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'

const getFirstName = (fullName) => {
  if (typeof fullName !== 'string') return ''
  const trimmed = fullName.trim()
  if (!trimmed) return ''
  return trimmed.split(/\s+/)[0]
}

const CloudDeployIllustration = () => (
  <svg
    viewBox="0 0 320 150"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="h-auto w-56 shrink-0 select-none lg:w-64 xl:w-72"
  >
    <defs>
      <linearGradient id="dm-banner-cloud" x1="48" y1="68" x2="210" y2="142" gradientUnits="userSpaceOnUse">
        <stop stopColor="#FFFFFF" />
        <stop offset="1" stopColor="#EDE9FE" />
      </linearGradient>
      <linearGradient id="dm-banner-rocket" x1="232" y1="22" x2="262" y2="82" gradientUnits="userSpaceOnUse">
        <stop stopColor="#7C3AED" />
        <stop offset="1" stopColor="#5B21B6" />
      </linearGradient>
      <linearGradient id="dm-banner-flame" x1="222" y1="78" x2="235" y2="96" gradientUnits="userSpaceOnUse">
        <stop stopColor="#C4B5FD" />
        <stop offset="1" stopColor="#7C3AED" stopOpacity="0" />
      </linearGradient>
    </defs>

    {/* Subtle dashed deployment orbit */}
    <path
      d="M114 114C144 68 186 48 232 48"
      stroke="#A78BFA"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeDasharray="4 6"
      opacity="0.7"
    />
    <path
      d="M180 116C204 102 224 88 238 72"
      stroke="#C4B5FD"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeDasharray="3 5"
      opacity="0.65"
    />

    {/* Subtle ambient dots */}
    <circle cx="38" cy="48" r="3" fill="#C4B5FD" opacity="0.6" />
    <circle cx="152" cy="30" r="2.5" fill="#A78BFA" opacity="0.55" />
    <circle cx="292" cy="86" r="3" fill="#DDD6FE" opacity="0.9" />
    <circle cx="192" cy="24" r="2" fill="#7C3AED" opacity="0.45" />

    {/* Floating code badge */}
    <g>
      <rect
        x="18"
        y="74"
        width="54"
        height="34"
        rx="10"
        fill="#FFFFFF"
        stroke="#DDD6FE"
        strokeWidth="1.5"
      />
      <path
        d="M36 86L30 91L36 96"
        stroke="#6D28D9"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M54 86L60 91L54 96"
        stroke="#6D28D9"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M47 83L43 99"
        stroke="#A78BFA"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </g>

    {/* Primary cloud shape */}
    <path
      d="M92 136H198C212.359 136 224 124.359 224 110C224 96.494 213.699 85.394 200.517 84.119C196.762 66.382 181.036 53 162.167 53C146.506 53 132.999 62.176 126.733 75.448C123.562 74.506 120.205 74 116.727 74C100.309 74 87 87.309 87 103.727C87 104.349 87.019 104.966 87.057 105.578C76.787 107.601 69 116.678 69 127.5C69 132.194 72.806 136 77.5 136H92Z"
      fill="url(#dm-banner-cloud)"
      stroke="#DDD6FE"
      strokeWidth="1.5"
    />

    {/* Deployment upload nodes inside cloud */}
    <rect x="116" y="102" width="58" height="22" rx="7" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1.25" />
    <circle cx="128" cy="113" r="4" fill="#16A34A" opacity="0.85" />
    <rect x="137" y="110" width="28" height="3" rx="1.5" fill="#CBD5E1" />
    <rect x="137" y="115" width="18" height="2.5" rx="1.25" fill="#E2E8F0" />

    {/* Rocket exhaust */}
    <path
      d="M229 73L214 96L237 81L229 73Z"
      fill="url(#dm-banner-flame)"
    />

    {/* Rocket body rotated diagonally */}
    <g transform="translate(248 52) rotate(36)">
      {/* Side fins */}
      <path d="M-9 10L-17 20L-8 19Z" fill="#A78BFA" />
      <path d="M9 10L17 20L8 19Z" fill="#A78BFA" />
      {/* Body */}
      <path
        d="M0 -28C8 -18 11 -5 10 14H-10C-11 -5 -8 -18 0 -28Z"
        fill="url(#dm-banner-rocket)"
      />
      {/* Nose highlight */}
      <path
        d="M0 -28C4 -21 6 -13 6 -5H-6C-6 -13 -4 -21 0 -28Z"
        fill="#FFFFFF"
        opacity="0.18"
      />
      {/* Window */}
      <circle cx="0" cy="-4" r="4.5" fill="#FFFFFF" />
      <circle cx="0" cy="-4" r="2.5" fill="#C4B5FD" />
      {/* Base ring */}
      <rect x="-7" y="14" width="14" height="4" rx="2" fill="#4C1D95" />
    </g>

    {/* Subtle deployment spark */}
    <path
      d="M284 26L286 31L291 33L286 35L284 40L282 35L277 33L282 31L284 26Z"
      fill="#7C3AED"
      opacity="0.55"
    />
  </svg>
)

export const WelcomeBanner = ({ projectCount = null }) => {
  const { user } = useAuth()
  const firstName = getFirstName(user?.name)
  const heading = firstName ? `Welcome back, ${firstName}` : 'Welcome back'
  const showProjectCount =
    typeof projectCount === 'number' &&
    Number.isFinite(projectCount) &&
    projectCount > 0

  return (
    <section
      aria-labelledby="dashboard-welcome-heading"
      className="relative overflow-hidden rounded-xl border border-violet-200/70 bg-gradient-to-r from-[#ede9fe]/80 via-[#f5f3ff] to-white px-5 py-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-6 lg:px-8 lg:py-7"
    >
      <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-6">
        <div className="min-w-0 max-w-xl">
          <h2
            id="dashboard-welcome-heading"
            className="text-2xl font-semibold tracking-tight text-foreground sm:text-[26px]"
          >
            {heading}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
            Manage your projects, deployments and hosting from one place.
          </p>

          {showProjectCount ? (
            <div className="mt-3.5 inline-flex items-center gap-2 rounded-full border border-violet-200/80 bg-white/90 px-3 py-1 text-xs font-medium text-foreground shadow-xs">
              <FolderKanban
                className="size-3.5 text-primary"
                aria-hidden="true"
              />
              <span className="tabular-nums">
                {projectCount} {projectCount === 1 ? 'project' : 'projects'}
              </span>
              <span className="text-muted-foreground">· Your projects</span>
            </div>
          ) : null}
        </div>

        <div className="hidden md:flex md:items-center md:justify-end">
          <CloudDeployIllustration />
        </div>
      </div>
    </section>
  )
}

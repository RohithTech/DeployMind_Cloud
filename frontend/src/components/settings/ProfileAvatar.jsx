import { getUserInitials } from '@/utils/authError'

export const ProfileAvatar = ({ name }) => (
  <div
    aria-hidden="true"
    className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 via-violet-600 to-indigo-700 text-xl font-bold tracking-wide text-white shadow-sm ring-4 ring-white/80 sm:size-[72px]"
  >
    {getUserInitials(name) || '?'}
  </div>
)

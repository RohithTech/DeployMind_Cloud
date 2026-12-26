import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { getUserInitials } from '@/utils/authError'

export const ProfileAvatar = ({ name, avatarUrl }) => {
  const initials = getUserInitials(name) || '?'

  return (
    <Avatar className="size-16 shrink-0 rounded-2xl border border-border bg-card shadow-xs ring-2 ring-primary/15 after:rounded-2xl after:border-transparent sm:size-[72px]">
      {avatarUrl ? (
        <AvatarImage
          src={avatarUrl}
          alt={name || 'User avatar'}
          className="rounded-2xl object-cover"
        />
      ) : null}
      <AvatarFallback className="rounded-2xl bg-primary/15 text-xl font-bold tracking-wide text-primary">
        {initials}
      </AvatarFallback>
    </Avatar>
  )
}

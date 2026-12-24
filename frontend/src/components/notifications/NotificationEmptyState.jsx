import { Bell } from 'lucide-react'

export const NotificationEmptyState = ({ filter = 'all' }) => (
  <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
    <div className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
      <Bell className="size-4" aria-hidden="true" />
    </div>
    {filter === 'unread' ? (
      <p className="mt-1 text-sm font-medium text-foreground">
        No unread notifications.
      </p>
    ) : (
      <>
        <p className="mt-1 text-sm font-medium text-foreground">
          You&apos;re all caught up
        </p>
        <p className="max-w-[240px] text-xs text-muted-foreground">
          New project and publishing updates will appear here.
        </p>
      </>
    )}
  </div>
)

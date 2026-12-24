import { useState } from 'react'
import { Bell } from 'lucide-react'
import { NotificationPanel } from '@/components/notifications/NotificationPanel'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useNotifications } from '@/hooks/useNotifications'

export const NotificationBell = () => {
  const [open, setOpen] = useState(false)
  const { unreadCount } = useNotifications()

  const badgeLabel = unreadCount > 9 ? '9+' : String(unreadCount)
  const ariaLabel =
    unreadCount > 0
      ? `Notifications (${unreadCount} unread)`
      : 'Notifications'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={ariaLabel}
              className="relative size-10 rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 sm:size-9"
            >
              <Bell className="size-4" aria-hidden="true" />
              {unreadCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white tabular-nums"
                >
                  {badgeLabel}
                </span>
              ) : null}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Notifications</TooltipContent>
      </Tooltip>

      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[calc(100vw-1.5rem)] max-w-[380px] overflow-hidden rounded-xl border border-border bg-popover p-0 shadow-md"
      >
        <NotificationPanel onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

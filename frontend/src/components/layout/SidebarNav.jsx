import { NavLink } from 'react-router-dom'
import { NAV_ITEMS } from '@/constants/navigation'
import { cn } from '@/lib/utils'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

export const SidebarNav = ({
  collapsed = false,
  onItemClick,
  ariaLabel = 'Primary navigation',
}) => {
  return (
    <nav
      aria-label={ariaLabel}
      className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4"
    >
      <ul className="flex flex-col gap-1.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon

          const linkElement = (
            <NavLink
              to={item.path}
              end={item.end}
              onClick={onItemClick}
              aria-label={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'group flex h-11 items-center rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar motion-reduce:transition-none',
                  collapsed ? 'mx-auto w-11 justify-center px-0' : 'w-full gap-3 px-3',
                  isActive
                    ? 'bg-sidebar-primary font-semibold text-sidebar-primary-foreground'
                    : 'text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
                )
              }
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              {collapsed ? (
                <span className="sr-only">
                  {item.comingSoon ? `${item.label} (Coming soon)` : item.label}
                </span>
              ) : (
                <>
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.comingSoon ? (
                    <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-sidebar-foreground/75">
                      Soon
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
          )

          return (
            <li key={item.id}>
              {collapsed ? (
                <Tooltip>
                  <TooltipTrigger asChild>{linkElement}</TooltipTrigger>
                  <TooltipContent side="right" sideOffset={12}>
                    {item.comingSoon ? `${item.label} (Coming soon)` : item.label}
                  </TooltipContent>
                </Tooltip>
              ) : (
                linkElement
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

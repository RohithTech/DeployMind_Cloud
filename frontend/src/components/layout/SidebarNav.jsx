import { NavLink } from 'react-router-dom'
import { NAV_GROUPS } from '@/constants/navigation'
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
      <div className="space-y-5">
        {NAV_GROUPS.map((group, groupIndex) => (
          <div key={group.id}>
            {!collapsed ? (
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/45">
                {group.label}
              </p>
            ) : groupIndex > 0 ? (
              <div
                aria-hidden="true"
                className="mx-2 mb-3 border-t border-sidebar-border/60"
              />
            ) : null}

            <ul className="flex flex-col gap-1">
              {group.items.map((item) => {
                const Icon = item.icon

                const linkElement = (
                  <NavLink
                    to={item.path}
                    end={item.end}
                    onClick={onItemClick}
                    aria-label={collapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'group flex h-11 items-center rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar motion-reduce:transition-none lg:h-10',
                        collapsed
                          ? 'mx-auto w-10 justify-center px-0'
                          : 'w-full gap-3 px-3',
                        isActive
                          ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground ring-1 ring-inset ring-sidebar-ring/20'
                          : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-foreground'
                      )
                    }
                  >
                    <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                    {collapsed ? (
                      <span className="sr-only">{item.label}</span>
                    ) : (
                      <span className="flex-1 truncate">{item.label}</span>
                    )}
                  </NavLink>
                )

                return (
                  <li key={item.id}>
                    {collapsed ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{linkElement}</TooltipTrigger>
                        <TooltipContent side="right" sideOffset={12}>
                          {item.label}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      linkElement
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  )
}

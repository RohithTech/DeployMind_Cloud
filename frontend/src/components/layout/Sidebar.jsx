import { BrandLogo } from '@/components/layout/BrandLogo'
import { SidebarNav } from '@/components/layout/SidebarNav'
import { cn } from '@/lib/utils'

export const Sidebar = ({ collapsed = false }) => {
  return (
    <aside
      aria-label="Sidebar"
      data-collapsed={collapsed}
      className={cn(
        'sticky top-0 hidden h-dvh shrink-0 flex-col overflow-x-hidden border-r border-sidebar-border/60 bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-in-out motion-reduce:transition-none lg:flex',
        collapsed ? 'w-[72px]' : 'w-60'
      )}
    >
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-sidebar-border/50',
          collapsed ? 'justify-center px-2' : 'px-5'
        )}
      >
        <BrandLogo collapsed={collapsed} />
      </div>

      <SidebarNav collapsed={collapsed} ariaLabel="Primary navigation" />
    </aside>
  )
}

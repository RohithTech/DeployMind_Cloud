import { X } from 'lucide-react'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { SidebarNav } from '@/components/layout/SidebarNav'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

export const MobileSidebar = ({ open, onOpenChange, triggerRef }) => {
  const handleClose = () => {
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        showCloseButton={false}
        overlayClassName="bg-black/50"
        onCloseAutoFocus={(event) => {
          if (triggerRef?.current) {
            event.preventDefault()
            triggerRef.current.focus()
          }
        }}
        className="flex h-dvh max-w-[85vw] flex-col gap-0 border-r border-sidebar-border bg-sidebar p-0 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-sidebar-foreground data-[side=left]:w-[min(280px,85vw)] lg:hidden"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>DeployMind Navigation</SheetTitle>
          <SheetDescription>
            Navigate between Dashboard, Projects, Deployments, Settings, and Help.
          </SheetDescription>
        </SheetHeader>

        <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-border/50 px-4 md:h-16">
          <BrandLogo onNavigate={handleClose} />
          <SheetClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close navigation menu"
              className="size-11 rounded-lg text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring sm:size-8"
            >
              <X className="size-5" aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>

        <SidebarNav
          collapsed={false}
          onItemClick={handleClose}
          ariaLabel="Mobile navigation"
        />
      </SheetContent>
    </Sheet>
  )
}

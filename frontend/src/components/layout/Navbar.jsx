import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Bell,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Loader2,
  LogOut,
  Menu,
  MonitorOff,
  Search,
  Settings,
  User,
} from 'lucide-react'
import { getUserInitials } from '@/utils/authError'
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { GlobalSearch } from '@/components/layout/GlobalSearch'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

const shouldIgnoreSearchShortcut = (target, isSearchOpen) => {
  if (isSearchOpen) return false

  if (target instanceof HTMLElement) {
    if (
      target.getAttribute('type') === 'password' ||
      target.getAttribute('autocomplete') === 'one-time-code' ||
      target.closest('[data-slot="input-otp"]')
    ) {
      return true
    }
  }

  // Avoid opening Global Search on top of another active modal dialog
  if (document.querySelector('[role="dialog"][data-state="open"]')) {
    return true
  }

  return false
}

export const Navbar = ({
  title = 'Dashboard',
  breadcrumbs = [],
  backTo,
  user = null,
  notifications = [],
  showNotifications = false,
  onToggleSidebar,
  toggleButtonRef,
  sidebarExpanded,
  onNavigateProfile,
  onNavigateSettings,
  onNavigateHelp,
  onLogout,
  onLogoutAll,
  logoutAllOpen = false,
  onLogoutAllDialogOpenChange = () => {},
  isLoggingOut = false,
}) => {
  const [searchOpen, setSearchOpen] = useState(false)
  const searchOpenRef = useRef(false)
  const desktopSearchTriggerRef = useRef(null)
  const mobileSearchTriggerRef = useRef(null)
  const lastSearchTriggerRef = useRef(null)

  useEffect(() => {
    searchOpenRef.current = searchOpen
  }, [searchOpen])

  const openSearchFromTrigger = useCallback((triggerElement) => {
    lastSearchTriggerRef.current = triggerElement || null
    setSearchOpen(true)
  }, [])

  const handleSearchOpenChange = useCallback((nextOpen) => {
    setSearchOpen(nextOpen)
    if (!nextOpen) {
      const target = lastSearchTriggerRef.current
      lastSearchTriggerRef.current = null
      if (target && typeof target.focus === 'function' && target.isConnected) {
        window.requestAnimationFrame(() => {
          target.focus()
        })
      }
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (shouldIgnoreSearchShortcut(event.target, searchOpenRef.current)) {
          return
        }
        event.preventDefault()
        if (searchOpenRef.current) {
          handleSearchOpenChange(false)
        } else {
          const active =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null
          openSearchFromTrigger(active)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleSearchOpenChange, openSearchFromTrigger])

  const hasBreadcrumbs = Array.isArray(breadcrumbs) && breadcrumbs.length > 0
  const unreadCount = Array.isArray(notifications)
    ? notifications.filter((item) => !item?.read).length
    : 0
  const isSignedIn = Boolean(user && (user.name || user.email))
  const displayName = isSignedIn
    ? user.name || user.email
    : 'Guest'
  const displayInitial = isSignedIn
    ? user.initial || getUserInitials(user.name || user.email)
    : ''

  return (
    <>
      <header className="sticky top-0 z-40 flex h-14 w-full items-center justify-between gap-2 border-b border-border bg-navbar px-3 text-navbar-foreground sm:px-4 md:h-16 md:gap-4 md:px-6">
        {/* Left Section: Sidebar toggle, dynamic title, optional breadcrumbs */}
        <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-initial md:gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={toggleButtonRef}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onToggleSidebar}
                aria-label="Toggle sidebar"
                aria-expanded={sidebarExpanded}
                className="size-11 shrink-0 rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 sm:size-9"
              >
                <Menu className="size-5" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Toggle sidebar</TooltipContent>
          </Tooltip>

          {hasBreadcrumbs ? (
            <>
              <nav
                aria-label={`Breadcrumb: ${breadcrumbs.map((crumb) => crumb.label).join(' / ')}`}
                className="flex min-w-0 items-center gap-1.5 sm:gap-2"
              >
                {backTo ? (
                  <Button
                    asChild
                    variant="ghost"
                    size="icon-sm"
                    className="size-11 shrink-0 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground sm:size-8"
                  >
                    <Link to={backTo} aria-label="Go back">
                      <ArrowLeft className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : null}

                <ol className="flex min-w-0 items-center gap-1.5 text-sm sm:text-base">
                  {breadcrumbs.map((crumb, index) => {
                    const isLast = index === breadcrumbs.length - 1
                    return (
                      <Fragment key={`${crumb.label}-${index}`}>
                        <li
                          aria-current={isLast ? 'page' : undefined}
                          title={crumb.label}
                          className={
                            isLast
                              ? 'min-w-0 max-w-[160px] truncate font-semibold text-foreground sm:max-w-[220px] md:max-w-[280px]'
                              : 'hidden max-w-[160px] shrink-0 truncate text-muted-foreground sm:inline-flex md:max-w-[220px]'
                          }
                        >
                          {crumb.to && !isLast ? (
                            <Link
                              to={crumb.to}
                              className="truncate rounded-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              {crumb.label}
                            </Link>
                          ) : (
                            <span className="truncate">{crumb.label}</span>
                          )}
                        </li>
                        {!isLast ? (
                          <li
                            aria-hidden="true"
                            className="hidden shrink-0 text-muted-foreground/70 sm:inline-flex"
                          >
                            <ChevronRight className="size-4" />
                          </li>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </ol>
              </nav>
              <h1 className="sr-only">{title}</h1>
            </>
          ) : (
            <h1 className="truncate text-lg font-semibold tracking-tight text-foreground sm:text-xl md:text-[22px]">
              {title}
            </h1>
          )}
        </div>

        {/* Center Section: Responsive Global Search Trigger */}
        <div className="hidden min-w-0 flex-1 items-center justify-center px-2 sm:flex md:px-4">
          <button
            ref={desktopSearchTriggerRef}
            type="button"
            onClick={() => openSearchFromTrigger(desktopSearchTriggerRef.current)}
            aria-label="Search projects or actions"
            aria-keyshortcuts="Control+K Meta+K"
            className="flex h-10 w-full max-w-[260px] items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm text-muted-foreground transition-colors hover:border-ring/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none md:max-w-[340px] lg:max-w-[420px]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="truncate">Search projects or actions...</span>
            </span>
            <kbd className="hidden shrink-0 items-center rounded-md border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground md:inline-flex">
              Ctrl + K
            </kbd>
          </button>
        </div>

        {/* Right Section: Mobile Search, Optional Notifications, User Profile Menu */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            ref={mobileSearchTriggerRef}
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => openSearchFromTrigger(mobileSearchTriggerRef.current)}
            aria-label="Search projects or actions"
            className="size-11 rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 sm:size-9 sm:hidden"
          >
            <Search className="size-5" aria-hidden="true" />
          </Button>

          {/* Notifications Popover (hidden until real notification backend is connected) */}
          {showNotifications ? (
            <Popover>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Notifications"
                      className="relative size-9 rounded-lg text-foreground transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                      <Bell className="size-5" aria-hidden="true" />
                      {unreadCount > 0 ? (
                        <Badge
                          aria-label={`${unreadCount} unread notifications`}
                          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </Badge>
                      ) : null}
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom">Notifications</TooltipContent>
              </Tooltip>

              <PopoverContent
                align="end"
                sideOffset={8}
                className="w-72 rounded-xl border border-border bg-popover p-0 shadow-sm sm:w-80"
              >
                <div className="flex items-center justify-between px-4 py-3">
                  <h2 className="text-sm font-semibold text-foreground">
                    Notifications
                  </h2>
                  {unreadCount > 0 ? (
                    <Badge
                      variant="secondary"
                      className="bg-accent text-xs font-medium text-accent-foreground"
                    >
                      {unreadCount} new
                    </Badge>
                  ) : null}
                </div>
                <Separator />
                {notifications.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
                    <div className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                      <Bell className="size-4" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-foreground">
                      No notifications yet
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Deployment updates and alerts will appear here.
                    </p>
                  </div>
                ) : (
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                    {notifications.map((item) => (
                      <li
                        key={item.id}
                        className="px-4 py-3 text-sm transition-colors hover:bg-secondary/60"
                      >
                        <p className="font-medium text-foreground">
                          {item.title}
                        </p>
                        {item.description ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {item.description}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </PopoverContent>
            </Popover>
          ) : null}

          {/* Theme Switcher */}
          <ThemeSwitcher />

          {/* Session Notification Center */}
          <NotificationBell />

          {/* User Profile Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Account menu for ${displayName}`}
                className="flex h-11 items-center gap-2 rounded-lg px-1 transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none sm:h-9 sm:px-2"
              >
                <Avatar className="size-8 after:border-transparent">
                  {user?.avatarUrl ? (
                    <AvatarImage src={user.avatarUrl} alt={displayName} />
                  ) : null}
                  <AvatarFallback
                    className={
                      isSignedIn
                        ? 'bg-primary text-xs font-semibold text-primary-foreground'
                        : 'bg-secondary text-muted-foreground'
                    }
                  >
                    {isSignedIn ? (
                      displayInitial
                    ) : (
                      <User className="size-4" aria-hidden="true" />
                    )}
                  </AvatarFallback>
                </Avatar>
                <span className="hidden max-w-[120px] truncate text-sm font-medium text-foreground sm:inline">
                  {displayName}
                </span>
                <ChevronDown
                  className="hidden size-4 shrink-0 text-muted-foreground sm:inline"
                  aria-hidden="true"
                />
              </button>
            </DropdownMenuTrigger>

            <DropdownMenuContent
              align="end"
              sideOffset={8}
              className="w-52 rounded-xl border border-border bg-popover p-1.5 shadow-sm"
            >
              <DropdownMenuLabel className="px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {displayName}
                  </p>
                  {isSignedIn && user.role ? (
                    <Badge
                      variant="secondary"
                      className="h-5 shrink-0 px-1.5 text-[10px] font-medium capitalize"
                    >
                      {user.role}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-xs font-normal text-muted-foreground">
                  {isSignedIn ? user.email || 'Authenticated account' : 'Not signed in'}
                </p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {onNavigateProfile ? (
                <DropdownMenuItem
                  onSelect={onNavigateProfile}
                  className="min-h-11 rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
                >
                  <User className="size-4" aria-hidden="true" />
                  <span>Profile</span>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                disabled={!onNavigateSettings}
                onSelect={onNavigateSettings}
                className="min-h-11 rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
              >
                <Settings className="size-4" aria-hidden="true" />
                <span>Settings</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!onNavigateHelp}
                onSelect={onNavigateHelp}
                className="min-h-11 rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
              >
                <CircleHelp className="size-4" aria-hidden="true" />
                <span>Help &amp; Support</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!onLogout || isLoggingOut}
                onSelect={onLogout}
                variant="destructive"
                className="min-h-11 rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
              >
                {isLoggingOut ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="size-4" aria-hidden="true" />
                )}
                <span>{isLoggingOut ? 'Signing out...' : 'Log out'}</span>
              </DropdownMenuItem>
              {onLogoutAll ? (
                <DropdownMenuItem
                  disabled={isLoggingOut || !isSignedIn}
                  onSelect={() => onLogoutAllDialogOpenChange(true)}
                  variant="destructive"
                  className="min-h-11 rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
                >
                  <MonitorOff className="size-4" aria-hidden="true" />
                  <span>Log out of all devices</span>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Accessible Global Search Command Palette */}
      <GlobalSearch open={searchOpen} onOpenChange={handleSearchOpenChange} />

      {/* Accessible confirmation dialog for signing out of all devices */}
      <Dialog
        open={logoutAllOpen}
        onOpenChange={(open) => {
          if (!isLoggingOut) onLogoutAllDialogOpenChange(open)
        }}
      >
        <DialogContent className="sm:max-w-md rounded-xl border border-border bg-card p-6 shadow-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-foreground">
              Sign out of all devices?
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
              This will end your active sessions on this and other devices.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 -mx-6 -mb-6 rounded-b-xl border-t border-border bg-secondary/40 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              disabled={isLoggingOut}
              onClick={() => onLogoutAllDialogOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isLoggingOut}
              onClick={async () => {
                const ok = await onLogoutAll?.()
                if (ok) onLogoutAllDialogOpenChange(false)
              }}
            >
              {isLoggingOut ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>Signing out...</span>
                </>
              ) : (
                <span>Sign out of all devices</span>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

import { useCallback, useRef, useState } from 'react'
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { MobileSidebar } from '@/components/layout/MobileSidebar'
import { Navbar } from '@/components/layout/Navbar'
import { Sidebar } from '@/components/layout/Sidebar'
import { useAuth } from '@/hooks/useAuth'
import { useSidebar } from '@/hooks/useSidebar'
import { logoutAllDevices, logoutUser } from '@/services/auth.service'

export const DashboardLayout = () => {
  const matches = useMatches()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const toggleButtonRef = useRef(null)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [logoutAllDialogOpen, setLogoutAllDialogOpen] = useState(false)
  const [dynamicBreadcrumb, setDynamicBreadcrumb] = useState(null)
  const {
    isCollapsed,
    isMobileOpen,
    isDesktop,
    setIsMobileOpen,
    toggleSidebar,
  } = useSidebar()

  const activeRouteHandle = [...matches]
    .reverse()
    .find((match) => match.handle?.title || match.handle?.breadcrumbs)?.handle

  const matchingOverride =
    dynamicBreadcrumb && dynamicBreadcrumb.pathname === location.pathname
      ? dynamicBreadcrumb
      : null

  const effectiveTitle = matchingOverride?.title ?? activeRouteHandle?.title ?? 'Dashboard'
  const effectiveBreadcrumbs =
    matchingOverride?.breadcrumbs ?? activeRouteHandle?.breadcrumbs ?? []
  const effectiveBackTo = matchingOverride?.backTo ?? activeRouteHandle?.backTo

  const handleLogout = useCallback(async () => {
    if (isLoggingOut) return
    setIsLoggingOut(true)
    try {
      const result = await logoutUser()
      toast.dismiss()
      if (result.serverConfirmed) {
        toast.success('Signed out successfully')
      } else {
        toast.warning('Signed out locally', {
          description:
            'Server-side logout could not be confirmed. You can retry from the sign-in screen.',
        })
      }
      navigate('/login', { replace: true })
    } finally {
      setIsLoggingOut(false)
    }
  }, [isLoggingOut, navigate])

  const handleLogoutAll = useCallback(async () => {
    if (isLoggingOut) return false
    setIsLoggingOut(true)
    try {
      const result = await logoutAllDevices()
      toast.dismiss()
      if (result.ok) {
        toast.success('Signed out of all devices', {
          description: 'All active sessions have been revoked.',
        })
        navigate('/login', { replace: true })
        return true
      }

      toast.error('Could not sign out of all devices', {
        description:
          result.error?.message || 'Please check your connection and try again.',
      })
      return false
    } finally {
      setIsLoggingOut(false)
    }
  }, [isLoggingOut, navigate])

  const requestLogoutAll = useCallback(() => {
    if (!isLoggingOut) setLogoutAllDialogOpen(true)
  }, [isLoggingOut])

  return (
    <div className="flex min-h-dvh w-full bg-background">
      <Sidebar collapsed={isCollapsed} />
      <MobileSidebar
        open={isMobileOpen}
        onOpenChange={setIsMobileOpen}
        triggerRef={toggleButtonRef}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Navbar
          title={effectiveTitle}
          breadcrumbs={effectiveBreadcrumbs}
          backTo={effectiveBackTo}
          user={user}
          onToggleSidebar={toggleSidebar}
          toggleButtonRef={toggleButtonRef}
          sidebarExpanded={isDesktop ? !isCollapsed : isMobileOpen}
          onNavigateProfile={() => navigate('/settings?tab=profile')}
          onNavigateSettings={() => navigate('/settings')}
          onNavigateHelp={() => navigate('/help')}
          onLogout={handleLogout}
          onLogoutAll={handleLogoutAll}
          logoutAllOpen={logoutAllDialogOpen}
          onLogoutAllDialogOpenChange={setLogoutAllDialogOpen}
          isLoggingOut={isLoggingOut}
        />

        <main className="min-w-0 flex-1 p-4 md:p-5 lg:p-6">
          <Outlet
            context={{
              setDynamicBreadcrumb,
              onLogout: handleLogout,
              onRequestLogoutAll: requestLogoutAll,
              isLoggingOut,
            }}
          />
        </main>
      </div>
    </div>
  )
}

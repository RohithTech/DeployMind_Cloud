import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import { useTheme } from '@/hooks/useTheme'
import { ThemeProvider } from '@/providers/ThemeProvider'
import {
  handleRemoteAuthEvent,
  initializeSession,
  registerQueryClient,
} from '@/services/session.service'
import { subscribeToAuthEvents } from '@/services/sessionSync'
import { useAuthStore } from '@/store/authStore'
import { useNotificationStore } from '@/store/notificationStore'

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  })

const ThemedToaster = ({ toastPosition }) => {
  const { resolvedTheme } = useTheme()

  return (
    <Toaster
      position={toastPosition}
      offset={{
        top: 'max(16px, env(safe-area-inset-top))',
        right: 'max(16px, env(safe-area-inset-right))',
      }}
      mobileOffset={{
        top: 'max(16px, env(safe-area-inset-top))',
        left: 'max(16px, env(safe-area-inset-left))',
        right: 'max(16px, env(safe-area-inset-right))',
      }}
      richColors
      theme={resolvedTheme}
    />
  )
}

export const AppProviders = ({ children }) => {
  const [queryClient] = useState(createQueryClient)
  const [toastPosition, setToastPosition] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 600px)').matches
      ? 'top-center'
      : 'top-right'
  )

  useEffect(() => {
    registerQueryClient(queryClient)
    initializeSession()

    const unsubscribe = subscribeToAuthEvents(handleRemoteAuthEvent)

    // Keep session-only notifications strictly isolated to the current authenticated user
    const unsubscribeNotifications = useAuthStore.subscribe((state) => {
      const activeId =
        state.authStatus === 'authenticated' && state.user?.id
          ? String(state.user.id)
          : null
      useNotificationStore.getState().syncUser(activeId)
    })

    // Re-verify session if browser restores a page from bfcache (Back/Forward cache)
    const handlePageShow = (event) => {
      if (event.persisted) {
        const { authStatus, logoutUnconfirmed } = useAuthStore.getState()
        if (logoutUnconfirmed || authStatus !== 'authenticated') {
          useAuthStore.getState().clearSession({ logoutUnconfirmed })
        } else {
          initializeSession({ force: true })
        }
      }
    }

    window.addEventListener('pageshow', handlePageShow)

    return () => {
      unsubscribe()
      unsubscribeNotifications()
      window.removeEventListener('pageshow', handlePageShow)
    }
  }, [queryClient])

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 600px)')
    const updateToastPosition = (event) => {
      setToastPosition(event.matches ? 'top-center' : 'top-right')
    }

    updateToastPosition(mediaQuery)
    mediaQuery.addEventListener('change', updateToastPosition)
    return () => mediaQuery.removeEventListener('change', updateToastPosition)
  }, [])

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          {children}
          <ThemedToaster toastPosition={toastPosition} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}

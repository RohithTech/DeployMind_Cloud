import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import {
  handleRemoteAuthEvent,
  initializeSession,
  registerQueryClient,
} from '@/services/session.service'
import { subscribeToAuthEvents } from '@/services/sessionSync'
import { useAuthStore } from '@/store/authStore'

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
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200}>
        {children}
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
          theme="light"
        />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

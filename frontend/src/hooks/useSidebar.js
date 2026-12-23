import { useCallback, useEffect, useState } from 'react'
import { SIDEBAR_STORAGE_KEY } from '@/constants/navigation'

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)'

const readCollapsedPreference = () => {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_STORAGE_KEY)
    return stored === 'true'
  } catch {
    return false
  }
}

const writeCollapsedPreference = (collapsed) => {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed))
  } catch {
    // Ignore storage errors (private browsing, quota, or disabled storage)
  }
}

export const useSidebar = () => {
  const [isCollapsed, setIsCollapsed] = useState(readCollapsedPreference)
  const [isMobileOpen, setIsMobileOpen] = useState(false)
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true
    return window.matchMedia(DESKTOP_MEDIA_QUERY).matches
  })

  useEffect(() => {
    writeCollapsedPreference(isCollapsed)
  }, [isCollapsed])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY)

    const handleChange = (event) => {
      setIsDesktop(event.matches)
      if (event.matches) {
        setIsMobileOpen(false)
      }
    }

    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  const toggleSidebar = useCallback(() => {
    if (isDesktop) {
      setIsCollapsed((prev) => !prev)
    } else {
      setIsMobileOpen((prev) => !prev)
    }
  }, [isDesktop])

  const closeMobileSidebar = useCallback(() => {
    setIsMobileOpen(false)
  }, [])

  return {
    isCollapsed,
    isMobileOpen,
    isDesktop,
    setIsMobileOpen,
    toggleSidebar,
    closeMobileSidebar,
  }
}

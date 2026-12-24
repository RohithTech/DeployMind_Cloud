import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'

export const THEME_STORAGE_KEY = 'deploymind-theme'
const VALID_THEMES = new Set(['light', 'dark', 'system'])

export const ThemeContext = createContext({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => {},
})

const getSystemPrefersDark = () => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

const readStoredTheme = () => {
  if (typeof window === 'undefined') return 'system'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return raw && VALID_THEMES.has(raw) ? raw : 'system'
  } catch {
    return 'system'
  }
}

const writeStoredTheme = (nextTheme) => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme)
  } catch {
    // Ignore storage unavailability (private browsing, quota, disabled storage)
  }
}

const applyResolvedThemeToDom = (resolved) => {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.style.colorScheme = resolved
}

export const ThemeProvider = ({ children }) => {
  const [theme, setThemeState] = useState(readStoredTheme)
  const [systemPrefersDark, setSystemPrefersDark] = useState(getSystemPrefersDark)

  const resolvedTheme =
    theme === 'dark' || (theme === 'system' && systemPrefersDark)
      ? 'dark'
      : 'light'

  useEffect(() => {
    applyResolvedThemeToDom(resolvedTheme)
  }, [resolvedTheme])

  // Listen to OS theme preference changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = (event) => {
      setSystemPrefersDark(event.matches)
    }
    setSystemPrefersDark(mediaQuery.matches)
    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  // Cross-tab synchronization via storage event
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const handleStorage = (event) => {
      if (event.key !== THEME_STORAGE_KEY) return
      const next = event.newValue
      if (next && VALID_THEMES.has(next)) {
        setThemeState(next)
      } else if (next === null) {
        setThemeState('system')
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  const setTheme = useCallback((nextTheme) => {
    if (!VALID_THEMES.has(nextTheme)) return
    setThemeState(nextTheme)
    writeStoredTheme(nextTheme)
  }, [])

  const value = useMemo(
    () => ({
      theme,
      resolvedTheme,
      setTheme,
    }),
    [theme, resolvedTheme, setTheme]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

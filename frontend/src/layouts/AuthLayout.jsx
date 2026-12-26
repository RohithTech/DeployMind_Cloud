import { useCallback, useMemo, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import authBackground from '@/assets/images/auth-background.webp'
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher'
import { PASSWORD_RESET_CONSTANTS } from '@/validations/auth.schema'
import '@/styles/auth.css'

/**
 * Reusable authentication shell keeping the cloud background and liquid-glass
 * styling stable across Login, Register, and Password Recovery pages.
 *
 * Holds temporary IN-MEMORY state only (recoveryEmail, authoritative expiresIn,
 * single-use resetToken, prefillEmail). NEVER written to localStorage,
 * sessionStorage, IndexedDB, URL query params, browser history, or console.
 */
export const AuthLayout = () => {
  const { pathname } = useLocation()
  const isLoginRoute = pathname === '/login'
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [recoveryExpiresIn, setRecoveryExpiresIn] = useState(
    PASSWORD_RESET_CONSTANTS.OTP_EXPIRY_SECONDS
  )
  const [recoveryResendCooldown, setRecoveryResendCooldown] = useState(
    PASSWORD_RESET_CONSTANTS.OTP_RESEND_COOLDOWN_SECONDS
  )
  const [resetToken, setResetToken] = useState('')
  const [recoveryNotice, setRecoveryNotice] = useState('')
  const [recoveryRedirectMessage, setRecoveryRedirectMessage] = useState('')
  const [prefillEmail, setPrefillEmail] = useState('')

  const startRecovery = useCallback(({ email, expiresIn, message }) => {
    setRecoveryEmail(email)
    setRecoveryExpiresIn(
      typeof expiresIn === 'number' && expiresIn > 0
        ? expiresIn
        : PASSWORD_RESET_CONSTANTS.OTP_EXPIRY_SECONDS
    )
    setRecoveryResendCooldown(PASSWORD_RESET_CONSTANTS.OTP_RESEND_COOLDOWN_SECONDS)
    setRecoveryNotice(message || '')
    setResetToken('')
    setRecoveryRedirectMessage('')
  }, [])

  const updateRecoveryTimers = useCallback(({ expiresIn, resendCooldown, message }) => {
    if (typeof expiresIn === 'number' && expiresIn > 0) {
      setRecoveryExpiresIn(expiresIn)
    }
    if (typeof resendCooldown === 'number' && resendCooldown > 0) {
      setRecoveryResendCooldown(resendCooldown)
    }
    if (typeof message === 'string') {
      setRecoveryNotice(message)
    }
  }, [])

  const setResetSession = useCallback(({ token }) => {
    setResetToken(token || '')
  }, [])

  const clearRecoveryState = useCallback(() => {
    setRecoveryEmail('')
    setRecoveryExpiresIn(PASSWORD_RESET_CONSTANTS.OTP_EXPIRY_SECONDS)
    setRecoveryResendCooldown(PASSWORD_RESET_CONSTANTS.OTP_RESEND_COOLDOWN_SECONDS)
    setResetToken('')
    setRecoveryNotice('')
  }, [])

  const clearRecoveryRedirectMessage = useCallback(() => {
    setRecoveryRedirectMessage('')
  }, [])

  const clearPrefillEmail = useCallback(() => {
    setPrefillEmail('')
  }, [])

  const outletContext = useMemo(
    () => ({
      recoveryEmail,
      recoveryExpiresIn,
      recoveryResendCooldown,
      resetToken,
      recoveryNotice,
      recoveryRedirectMessage,
      startRecovery,
      updateRecoveryTimers,
      setResetSession,
      clearRecoveryState,
      setRecoveryRedirectMessage,
      clearRecoveryRedirectMessage,
      prefillEmail,
      setPrefillEmail,
      clearPrefillEmail,
    }),
    [
      recoveryEmail,
      recoveryExpiresIn,
      recoveryResendCooldown,
      resetToken,
      recoveryNotice,
      recoveryRedirectMessage,
      startRecovery,
      updateRecoveryTimers,
      setResetSession,
      clearRecoveryState,
      clearRecoveryRedirectMessage,
      prefillEmail,
      clearPrefillEmail,
    ]
  )

  // Login uses its own dedicated split-screen layout while sharing in-memory outlet context.
  if (isLoginRoute) {
    return <Outlet context={outletContext} />
  }

  return (
    <div className="dm-auth-shell relative min-h-dvh w-full overflow-x-clip text-white">
      {/* Full-viewport cloud deployment artwork positioned to keep left illustration visible */}
      <img
        src={authBackground}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
        className="pointer-events-none fixed inset-0 h-full w-full select-none object-cover object-[22%_center] sm:object-[18%_center] lg:object-left"
      />

      {/* Subtle directional navy veil for contrast without hiding the cloud artwork */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-gradient-to-b from-[#050918]/55 via-[#050918]/50 to-[#050918]/68 dark:from-[#05070e]/75 dark:via-[#05070e]/68 dark:to-[#05070e]/85 lg:bg-gradient-to-r lg:from-transparent lg:via-[#050918]/18 lg:to-[#050918]/52 dark:lg:from-[#05070e]/35 dark:lg:via-[#05070e]/45 dark:lg:to-[#05070e]/78"
      />

      {/* Compact theme switcher anchored cleanly in top-right safe area */}
      <div className="fixed top-[max(1rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] z-30">
        <ThemeSwitcher variant="auth" />
      </div>

      <main className="relative z-10 mx-auto grid min-h-dvh w-full max-w-[1440px] grid-cols-1 items-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:grid-cols-12 lg:gap-8 lg:px-10 lg:py-6 xl:px-14">
        {/* Visual breathing room over the cloud deployment illustration on desktop */}
        <div className="hidden lg:col-span-6 lg:block xl:col-span-7" aria-hidden="true" />

        {/* Right-aligned glassmorphism authentication surface */}
        <div className="flex w-full items-center justify-center lg:col-span-6 lg:justify-end xl:col-span-5">
          <Outlet context={outletContext} />
        </div>
      </main>
    </div>
  )
}

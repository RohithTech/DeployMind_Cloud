import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Timestamp-based countdown hook that avoids drift, negative values,
 * duplicate StrictMode timers, and stale backgrounds when tabs are hidden.
 */
export const useCountdown = (initialSeconds = 0, { autoStart = false } = {}) => {
  const safeInitial = Math.max(0, Math.floor(Number(initialSeconds) || 0))
  const [targetTimestamp, setTargetTimestamp] = useState(() =>
    autoStart && safeInitial > 0 ? Date.now() + safeInitial * 1000 : null
  )
  const [secondsLeft, setSecondsLeft] = useState(() =>
    autoStart ? safeInitial : 0
  )
  const targetRef = useRef(targetTimestamp)

  const syncRemaining = useCallback(() => {
    const target = targetRef.current
    if (target === null) {
      setSecondsLeft(0)
      return 0
    }
    const remaining = Math.max(0, Math.ceil((target - Date.now()) / 1000))
    setSecondsLeft(remaining)
    if (remaining === 0) {
      targetRef.current = null
      setTargetTimestamp(null)
    }
    return remaining
  }, [])

  useEffect(() => {
    targetRef.current = targetTimestamp
  }, [targetTimestamp])

  useEffect(() => {
    if (targetTimestamp === null) return undefined

    const tick = () => {
      syncRemaining()
    }

    const intervalId = window.setInterval(tick, 250)

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tick()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [targetTimestamp, syncRemaining])

  const start = useCallback((durationSeconds = safeInitial) => {
    const duration = Math.max(0, Math.floor(Number(durationSeconds) || 0))
    if (duration === 0) {
      targetRef.current = null
      setTargetTimestamp(null)
      setSecondsLeft(0)
      return
    }
    const nextTarget = Date.now() + duration * 1000
    targetRef.current = nextTarget
    setTargetTimestamp(nextTarget)
    setSecondsLeft(duration)
  }, [safeInitial])

  const reset = useCallback(() => {
    targetRef.current = null
    setTargetTimestamp(null)
    setSecondsLeft(0)
  }, [])

  const isRunning = targetTimestamp !== null && secondsLeft > 0
  const isExpired = secondsLeft === 0

  return {
    secondsLeft,
    formatted: formatCountdown(secondsLeft),
    isRunning,
    isExpired,
    start,
    reset,
  }
}

export const formatCountdown = (totalSeconds = 0) => {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

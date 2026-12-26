import { api } from '@/services/api'
import {
  performLogout,
  performLogoutAllDevices,
  refreshSessionToken,
} from '@/services/session.service'
import { normalizeAuthError } from '@/utils/authError'

const createUnexpectedResponseError = (message) => ({
  isNormalizedAuthError: true,
  status: 500,
  code: 'UNEXPECTED_RESPONSE',
  field: null,
  message,
})

const isFullProfile = (user) => {
  const userId = user?.id ?? user?._id
  return Boolean(
    user &&
      typeof user === 'object' &&
      typeof userId === 'string' &&
      userId.trim() &&
      typeof user.name === 'string' &&
      user.name.trim() &&
      typeof user.email === 'string' &&
      user.email.trim() &&
      typeof user.role === 'string' &&
      user.role &&
      typeof user.status === 'string' &&
      user.status
  )
}

/**
 * Registers a new client account via POST /api/auth/register.
 * Note: Backend explicitly requires { name, email, password, confirmPassword }.
 * Registration does NOT return an access token or create an authenticated session.
 */
export const registerUser = async ({ name, email, password, confirmPassword }) => {
  try {
    const response = await api.post('/auth/register', {
      name: typeof name === 'string' ? name.trim() : name,
      email: typeof email === 'string' ? email.trim().toLowerCase() : email,
      password,
      confirmPassword,
    })

    const data = response?.data
    if (!data || data.success !== true || !isFullProfile(data.user)) {
      throw createUnexpectedResponseError(
        'Received an unexpected response during registration. Please try again.'
      )
    }

    return {
      message: data.message || 'Account created successfully.',
      user: data.user,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Authenticates a user via POST /api/auth/login.
 * Backend sets the HttpOnly refresh cookie (deploymind_refresh_token) and
 * returns a short-lived JWT accessToken plus public user info.
 */
export const loginUser = async ({ email, password }) => {
  try {
    const response = await api.post('/auth/login', {
      email: typeof email === 'string' ? email.trim().toLowerCase() : email,
      password,
    })

    const data = response?.data
    if (
      !data ||
      data.success !== true ||
      typeof data.accessToken !== 'string' ||
      !data.accessToken.trim() ||
      !data.user ||
      typeof data.user !== 'object'
    ) {
      throw createUnexpectedResponseError(
        'Received an unexpected response during sign in. Please try again.'
      )
    }

    return {
      message: data.message || 'Login successful.',
      accessToken: data.accessToken.trim(),
      user: data.user,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Renews the short-lived access token via POST /api/auth/refresh
 * using the browser-managed HttpOnly refresh cookie.
 */
export const refreshAccessToken = async () => {
  const accessToken = await refreshSessionToken()
  return { accessToken }
}

/**
 * Logs out the current browser session via POST /api/auth/logout.
 */
export const logoutUser = async () => {
  return performLogout()
}

/**
 * Revokes all sessions across all devices via POST /api/auth/logout-all.
 */
export const logoutAllDevices = async () => {
  return performLogoutAllDevices()
}

/**
 * Requests a password reset OTP via POST /api/auth/forgot-password.
 * Returns a generic message to avoid revealing account existence plus authoritative expiresIn.
 */
export const forgotPassword = async ({ email }) => {
  try {
    const response = await api.post('/auth/forgot-password', {
      email: typeof email === 'string' ? email.trim().toLowerCase() : email,
    })
    const data = response?.data

    if (!data || data.success !== true) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while requesting a verification code.'
      )
    }

    return {
      message:
        data.message ||
        'If the email is registered, a verification code will be sent.',
      expiresIn:
        typeof data.expiresIn === 'number' && data.expiresIn > 0
          ? data.expiresIn
          : null,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Resends a password reset OTP via POST /api/auth/resend-otp.
 * Backend enforces resend cooldown (retryAfterSeconds) and shared hourly limits.
 */
export const resendOtp = async ({ email }) => {
  try {
    const response = await api.post('/auth/resend-otp', {
      email: typeof email === 'string' ? email.trim().toLowerCase() : email,
    })
    const data = response?.data

    if (!data || data.success !== true) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while resending the verification code.'
      )
    }

    return {
      message:
        data.message ||
        'If the email is registered, a verification code will be sent.',
      expiresIn:
        typeof data.expiresIn === 'number' && data.expiresIn > 0
          ? data.expiresIn
          : null,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Verifies a 6-digit OTP via POST /api/auth/verify-otp.
 * Returns a short-lived single-use resetToken to be kept strictly in memory.
 */
export const verifyOtp = async ({ email, otp }) => {
  try {
    const response = await api.post('/auth/verify-otp', {
      email: typeof email === 'string' ? email.trim().toLowerCase() : email,
      otp: typeof otp === 'string' ? otp.trim() : otp,
    })
    const data = response?.data

    if (
      !data ||
      data.success !== true ||
      typeof data.resetToken !== 'string' ||
      !data.resetToken.trim()
    ) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while verifying your code.'
      )
    }

    return {
      message: data.message || 'OTP verified successfully.',
      resetToken: data.resetToken.trim(),
      expiresIn:
        typeof data.expiresIn === 'number' && data.expiresIn > 0
          ? data.expiresIn
          : null,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Resets the account password using a backend-issued single-use resetToken
 * via POST /api/auth/reset-password. Never logs the user in automatically.
 */
export const resetPassword = async ({ resetToken, newPassword, confirmPassword }) => {
  try {
    const response = await api.post('/auth/reset-password', {
      resetToken,
      newPassword,
      confirmPassword,
    })
    const data = response?.data

    if (!data || data.success !== true) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while resetting your password.'
      )
    }

    return {
      message:
        data.message ||
        'Password reset successful. Please log in with your new password.',
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Retrieves the currently authenticated user profile via GET /api/auth/me.
 * Requires a valid in-memory Bearer access token (attached by api.js interceptor).
 */
export const getCurrentUser = async () => {
  try {
    const response = await api.get('/auth/me')
    const data = response?.data

    if (!data || data.success !== true || !isFullProfile(data.user)) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while loading your account.'
      )
    }

    return {
      user: data.user,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Updates the authenticated user's name via PATCH /api/auth/profile.
 * Email, role, status, and other account fields are intentionally excluded.
 */
export const updateProfile = async (data) => {
  try {
    const response = await api.patch('/auth/profile', {
      name: data?.name,
    })
    const result = response?.data

    if (
      !result ||
      result.success !== true ||
      !isFullProfile(result.user)
    ) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while saving your profile.'
      )
    }

    return {
      message: result.message || 'Profile updated successfully.',
      user: result.user,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Changes the authenticated user's password via PATCH /api/auth/change-password.
 * The server revokes existing sessions; this request is never retried here.
 */
export const changePassword = async (data) => {
  try {
    const response = await api.patch('/auth/change-password', {
      currentPassword: data?.currentPassword,
      newPassword: data?.newPassword,
      confirmPassword: data?.confirmPassword,
    })
    const result = response?.data

    if (!result || result.success !== true) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while updating your password.'
      )
    }

    return {
      message: result.message || 'Password changed successfully.',
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Initiates fresh Google reauthentication for first-password creation
 * via POST /api/auth/google/reauth/start.
 */
export const startGooglePasswordCreateReauth = async () => {
  try {
    const response = await api.post('/auth/google/reauth/start', {})
    const result = response?.data

    if (
      !result ||
      result.success !== true ||
      typeof result.authorizationUrl !== 'string' ||
      !result.authorizationUrl.trim()
    ) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while starting Google verification.'
      )
    }

    return {
      authorizationUrl: result.authorizationUrl.trim(),
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Sets the first local password for a Google-only account after fresh Google reauth.
 * The single-use verification grant is carried via HttpOnly cookie automatically.
 */
export const createFirstPassword = async (data) => {
  try {
    const response = await api.post('/auth/create-password', {
      newPassword: data?.newPassword,
      confirmPassword: data?.confirmPassword,
    })
    const result = response?.data

    if (!result || result.success !== true) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while creating your password.'
      )
    }

    return {
      message: result.message || 'Password created successfully.',
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Starts explicit Google account linking after current-password confirmation.
 */
export const startGoogleConnect = async ({ currentPassword }) => {
  try {
    const response = await api.post('/auth/google/connect/start', {
      currentPassword,
    })
    const result = response?.data

    if (
      !result ||
      result.success !== true ||
      typeof result.authorizationUrl !== 'string' ||
      !result.authorizationUrl.trim()
    ) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while connecting Google.'
      )
    }

    return {
      authorizationUrl: result.authorizationUrl.trim(),
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

/**
 * Disconnects Google from a dual-provider account after current-password confirmation.
 */
export const disconnectGoogle = async ({ currentPassword }) => {
  try {
    const response = await api.post('/auth/google/disconnect', {
      currentPassword,
    })
    const result = response?.data

    if (!result || result.success !== true || !isFullProfile(result.user)) {
      throw createUnexpectedResponseError(
        'Received an unexpected response while disconnecting Google.'
      )
    }

    return {
      message: result.message || 'Google account disconnected successfully.',
      user: result.user,
    }
  } catch (error) {
    throw normalizeAuthError(error)
  }
}

const CODE_CONFIG = {
  // Registration & Login validation codes (backend/utils/authValidation.utils.js)
  MISSING_REQUIRED_FIELDS: {
    message: 'Please fill in all required fields.',
    field: null,
  },
  INVALID_NAME: {
    message: 'Full name must be between 2 and 80 valid characters.',
    field: 'name',
  },
  INVALID_EMAIL: {
    message: 'Enter a valid email address.',
    field: 'email',
  },
  WEAK_PASSWORD: {
    message:
      'Password does not meet security requirements. Use 12+ chars with 3+ character types (or a 16+ char multi-word passphrase).',
    field: 'password',
  },
  PASSWORD_TOO_LONG: {
    message: 'Password must not exceed 72 UTF-8 bytes.',
    field: 'password',
  },
  PASSWORD_MISMATCH: {
    message: 'Passwords do not match.',
    field: 'confirmPassword',
  },
  EMAIL_ALREADY_EXISTS: {
    message: 'An account with this email already exists.',
    field: 'email',
  },
  RESTRICTED_FIELD_NOT_ALLOWED: {
    message: 'Invalid registration request. Please try again.',
    field: null,
  },
  UNEXPECTED_FIELDS: {
    message: 'Invalid request fields. Please try again.',
    field: null,
  },
  UNSAFE_INPUT_KEYS: {
    message: 'Invalid characters detected in request.',
    field: null,
  },
  // Login & session codes (backend/services/auth.service.js)
  INVALID_CREDENTIALS: {
    message: 'Invalid email or password.',
    field: null,
  },
  ACCOUNT_INACTIVE: {
    message: 'This account is suspended or inactive. Please contact support.',
    field: null,
  },
  RATE_LIMIT_EXCEEDED: {
    message: 'Too many attempts. Please wait a moment and try again.',
    field: null,
  },
  AUTHENTICATION_REQUIRED: {
    message: 'Authentication required. Please sign in again.',
    field: null,
  },
  TOKEN_EXPIRED: {
    message: 'Your session has expired. Please sign in again.',
    field: null,
  },
  INVALID_ACCESS_TOKEN: {
    message: 'Your session is invalid. Please sign in again.',
    field: null,
  },
  TOKEN_REVOKED: {
    message: 'Your session has been revoked. Please sign in again.',
    field: null,
  },
  SESSION_REVOKED: {
    message: 'Your session has ended. Please sign in again.',
    field: null,
  },
  MISSING_REFRESH_TOKEN: {
    message: 'Please sign in to continue.',
    field: null,
  },
  INVALID_REFRESH_TOKEN: {
    message: 'Your session is invalid. Please sign in again.',
    field: null,
  },
  REFRESH_TOKEN_EXPIRED: {
    message: 'Your session has expired. Please sign in again.',
    field: null,
  },
  REFRESH_TOKEN_REUSED: {
    message: 'Your session was revoked for security. Please sign in again.',
    field: null,
  },
  CSRF_BLOCKED: {
    message: 'Cross-site request blocked for security.',
    field: null,
  },
  CSRF_ORIGIN_MISMATCH: {
    message: 'Request origin is not trusted. Please check application URL configuration.',
    field: null,
  },
  USER_NOT_FOUND: {
    message: 'Account could not be found. Please sign in again.',
    field: null,
  },
  // Password recovery codes (backend/services/auth.service.js & authValidation.utils.js)
  INVALID_OTP_FORMAT: {
    message: 'Verification code must be exactly 6 numerical digits.',
    field: 'otp',
  },
  INVALID_OR_EXPIRED_OTP: {
    message: 'Invalid or expired verification code.',
    field: 'otp',
  },
  OTP_EXPIRED: {
    message: 'Verification code has expired. Please request a new one.',
    field: null,
  },
  OTP_MAX_ATTEMPTS_EXCEEDED: {
    message: 'Maximum verification attempts exceeded. Please request a new code.',
    field: null,
  },
  OTP_RESEND_COOLDOWN: {
    message: 'Please wait before requesting another verification code.',
    field: null,
  },
  INVALID_RESET_TOKEN: {
    message: 'Invalid or expired password reset session. Please request a new code.',
    field: null,
  },
  INVALID_OR_EXPIRED_RESET_TOKEN: {
    message: 'Invalid or expired password reset session. Please request a new code.',
    field: null,
  },
  PASSWORD_REUSE_NOT_ALLOWED: {
    message: 'New password must be different from your current password.',
    field: 'newPassword',
  },
  INVALID_CURRENT_PASSWORD: {
    message: 'Current password is incorrect.',
    field: 'currentPassword',
  },
  // Google OAuth 2.0 / OIDC codes (backend/controllers/auth.controller.js)
  GOOGLE_AUTH_DISABLED: {
    message: 'Google sign-in is currently disabled. Please sign in with your email and password.',
    field: null,
  },
  GOOGLE_OAUTH_CANCELLED: {
    message: 'Google sign-in was cancelled. You can try again or use your email and password.',
    field: null,
  },
  GOOGLE_OAUTH_ERROR: {
    message: 'Google sign-in could not be completed. Please try again.',
    field: null,
  },
  INVALID_OAUTH_STATE: {
    message: 'Your Google sign-in session is invalid or expired. Please try again.',
    field: null,
  },
  OAUTH_BINDING_MISMATCH: {
    message: 'Browser verification failed for Google sign-in. Please try again in the same tab.',
    field: null,
  },
  OAUTH_STATE_EXPIRED: {
    message: 'Your Google sign-in session expired. Please try again.',
    field: null,
  },
  OAUTH_TEMPORARILY_UNAVAILABLE: {
    message: 'Google sign-in is temporarily unavailable. Please try again shortly.',
    field: null,
  },
  OAUTH_TRANSACTION_ERROR: {
    message: 'Unable to start Google sign-in. Please try again.',
    field: null,
  },
  GOOGLE_TOKEN_EXCHANGE_FAILED: {
    message: 'Unable to verify your Google sign-in response. Please try again.',
    field: null,
  },
  GOOGLE_ID_TOKEN_MISSING: {
    message: 'Google did not return valid identity information. Please try again.',
    field: null,
  },
  INVALID_GOOGLE_ID_TOKEN: {
    message: 'Google identity verification failed. Please try again.',
    field: null,
  },
  INVALID_GOOGLE_ISSUER: {
    message: 'Google identity verification failed. Please try again.',
    field: null,
  },
  INVALID_GOOGLE_AUDIENCE: {
    message: 'Google identity verification failed. Please try again.',
    field: null,
  },
  GOOGLE_ID_TOKEN_EXPIRED: {
    message: 'Your Google sign-in session expired. Please try again.',
    field: null,
  },
  INVALID_GOOGLE_NONCE: {
    message: 'Google identity verification failed. Please try again.',
    field: null,
  },
  GOOGLE_IDENTITY_INCOMPLETE: {
    message: 'Google did not provide the required account details. Please try again.',
    field: null,
  },
  GOOGLE_EMAIL_NOT_VERIFIED: {
    message: 'Your Google account email address is not verified.',
    field: null,
  },
  GOOGLE_ACCOUNT_LINK_REQUIRED: {
    message:
      'An account with this email already exists. Please sign in with your password instead.',
    field: null,
  },
  GOOGLE_AUTH_FAILED: {
    message: 'Unable to complete Google sign-in. Please try again.',
    field: null,
  },
  PASSWORD_LOGIN_NOT_ENABLED: {
    message: 'This account uses Google sign-in and does not have a password set.',
    field: null,
  },
  PASSWORD_NOT_CONFIGURED: {
    message:
      'No password is configured for this account. Use Create Password after verifying with Google.',
    field: null,
  },
  PASSWORD_ALREADY_CONFIGURED: {
    message: 'A password is already configured for this account. Use Change Password instead.',
    field: null,
  },
  GOOGLE_ACCOUNT_ALREADY_LINKED: {
    message: 'This Google account is already linked to another DeployMind account.',
    field: null,
  },
  GOOGLE_ALREADY_CONNECTED: {
    message: 'A Google account is already connected to your profile.',
    field: null,
  },
  GOOGLE_IDENTITY_MISMATCH: {
    message: 'The Google account used does not match your signed-in DeployMind account.',
    field: null,
  },
  GOOGLE_NOT_CONNECTED: {
    message: 'No Google account is currently connected to your profile.',
    field: null,
  },
  CANNOT_DISCONNECT_LAST_AUTH_METHOD: {
    message: 'Cannot disconnect Google because it is your only sign-in method. Create a password first.',
    field: null,
  },
  SECURITY_GRANT_REQUIRED: {
    message: 'Fresh Google verification is required before creating a password.',
    field: null,
  },
  SECURITY_GRANT_INVALID: {
    message: 'Your Google verification expired or was already used. Please verify again.',
    field: null,
  },
  SECURITY_GRANT_MISMATCH: {
    message: 'Security verification does not match your current session. Please verify again.',
    field: null,
  },
  SECURITY_GRANT_EXPIRED: {
    message: 'Your Google verification expired. Please verify again.',
    field: null,
  },
}

const AUTH_ROUTE_PREFIXES = [
  '/login',
  '/register',
  '/forgot-password',
  '/verify-otp',
  '/reset-password',
  '/auth/google/callback',
]

/**
 * Returns a safe, predefined user-friendly error message for OAuth redirect error codes.
 * Unknown or arbitrary query values fall back to a generic safe message.
 */
export const getOAuthErrorMessage = (code) => {
  if (typeof code !== 'string') return ''
  const trimmed = code.trim()
  if (!trimmed) return ''
  return CODE_CONFIG[trimmed]?.message || CODE_CONFIG.GOOGLE_AUTH_FAILED.message
}

/**
 * Normalizes Axios/backend errors into safe UI-friendly messages without
 * leaking stack traces, MongoDB internals, or raw request configuration.
 */
export const normalizeAuthError = (error) => {
  if (error && error.isNormalizedAuthError) {
    return error
  }

  const response = error?.response
  if (!response) {
    if (error?.code === 'ECONNABORTED') {
      return {
        isNormalizedAuthError: true,
        status: 0,
        code: 'REQUEST_TIMEOUT',
        field: null,
        message: 'Request timed out. Please check your connection and try again.',
      }
    }

    return {
      isNormalizedAuthError: true,
      status: 0,
      code: 'NETWORK_ERROR',
      field: null,
      message: 'Unable to reach the server. Please make sure the backend is running.',
    }
  }

  const status = response.status || 500
  const backendCode =
    typeof response.data?.code === 'string' ? response.data.code : null
  const mapped = backendCode ? CODE_CONFIG[backendCode] : null

  if (mapped) {
    return {
      isNormalizedAuthError: true,
      status,
      code: backendCode,
      field: mapped.field,
      message:
        backendCode === 'OTP_RESEND_COOLDOWN' &&
        typeof response.data?.details?.retryAfterSeconds === 'number'
          ? `Please wait ${response.data.details.retryAfterSeconds} second(s) before requesting another verification code.`
          : mapped.message,
      ...(response.data?.details !== undefined
        ? { details: response.data.details }
        : {}),
    }
  }

  if (status === 429) {
    return {
      isNormalizedAuthError: true,
      status,
      code: backendCode || 'RATE_LIMIT_EXCEEDED',
      field: null,
      message: 'Too many attempts. Please wait a moment and try again.',
    }
  }

  if (status >= 500) {
    return {
      isNormalizedAuthError: true,
      status,
      code: backendCode || 'INTERNAL_ERROR',
      field: null,
      message: 'Something went wrong on the server. Please try again shortly.',
    }
  }

  return {
    isNormalizedAuthError: true,
    status,
    code: backendCode || 'AUTH_REQUEST_FAILED',
    field: null,
    message:
      typeof response.data?.message === 'string' && response.data.message.length <= 160
        ? response.data.message
        : 'Unable to complete your request. Please try again.',
  }
}

/**
 * Generates clean 1–2 letter uppercase initials for avatar display.
 * e.g. "Rohith Kumar" -> "RK", "Rohith" -> "R"
 */
export const getUserInitials = (name = '') => {
  if (typeof name !== 'string') return ''
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase()
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase()
}

/**
 * Validates that a return path is a safe internal application route.
 * Rejects external URLs, protocol-relative URLs, backslashes, and auth pages.
 */
export const getSafeReturnPath = (candidate, fallback = '/dashboard') => {
  if (typeof candidate !== 'string') return fallback
  const trimmed = candidate.trim()
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\0\r\n]/.test(trimmed)
  ) {
    return fallback
  }

  try {
    const parsed = new URL(trimmed, 'http://local.invalid')
    if (parsed.origin !== 'http://local.invalid') return fallback
    const pathLower = parsed.pathname.toLowerCase()
    if (pathLower === '/' || AUTH_ROUTE_PREFIXES.some((p) => pathLower === p || pathLower.startsWith(`${p}/`))) {
      return fallback
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

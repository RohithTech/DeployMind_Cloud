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
}

const AUTH_ROUTE_PREFIXES = [
  '/login',
  '/register',
  '/forgot-password',
  '/verify-otp',
  '/reset-password',
]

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

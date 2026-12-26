import { z } from 'zod'

/**
 * Shared authentication validation aligned with backend/utils/authValidation.utils.js,
 * backend/models/user.model.js, and backend/services/token.service.js.
 */
export const MIN_NAME_LENGTH = 2
export const MAX_NAME_LENGTH = 80
export const MAX_EMAIL_LENGTH = 254
export const MAX_EMAIL_LOCAL_LENGTH = 64
export const MIN_PASSWORD_LENGTH = 12
export const BCRYPT_MAX_PASSWORD_BYTES = 72

export const PASSWORD_RESET_CONSTANTS = Object.freeze({
  OTP_LENGTH: 6,
  OTP_EXPIRY_SECONDS: 60,
  OTP_RESEND_COOLDOWN_SECONDS: 60,
  OTP_MAX_ATTEMPTS: 5,
  RESET_TOKEN_EXPIRY_SECONDS: 300,
})

const EMAIL_FORMAT_REGEX = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/
const OTP_FORMAT_REGEX = /^\d{6}$/

export const WEAK_PASSWORD_BLOCKLIST = new Set([
  'password1234',
  'password12345',
  'password@123',
  'password@1234',
  '123456789012',
  'qwertyuiop12',
  'admin@123456',
  'letmein12345',
  'welcome12345',
])

const getUtf8ByteLength = (value) => new TextEncoder().encode(value).length

export const emailSchema = z
  .string()
  .trim()
  .min(1, 'Email address is required.')
  .max(MAX_EMAIL_LENGTH, `Email address must not exceed ${MAX_EMAIL_LENGTH} characters.`)
  .refine(
    (value) => {
      if (!EMAIL_FORMAT_REGEX.test(value) || value.includes('..')) {
        return false
      }
      const [localPart] = value.split('@')
      return Boolean(localPart && localPart.length <= MAX_EMAIL_LOCAL_LENGTH)
    },
    { message: 'Enter a valid email address.' }
  )

export const maskEmail = (rawEmail = '') => {
  if (typeof rawEmail !== 'string') return ''
  const trimmed = rawEmail.trim().toLowerCase()
  const atIndex = trimmed.indexOf('@')
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return ''
  const local = trimmed.slice(0, atIndex)
  const domain = trimmed.slice(atIndex + 1)
  const maskedCount = Math.min(Math.max(local.length - 1, 3), 5)
  return `${local.charAt(0)}${'*'.repeat(maskedCount)}@${domain}`
}

/**
 * Evaluates password against exact backend rules (validatePasswordStrength).
 * Never trims or modifies the password string.
 */
export const evaluatePasswordRules = (password = '') => {
  const hasValue = typeof password === 'string' && password.length > 0
  const hasNullByte = hasValue && password.includes('\0')
  const isBlank = hasValue && !password.trim()
  const meetsMinLength = hasValue && password.length >= MIN_PASSWORD_LENGTH
  const byteLength = hasValue ? getUtf8ByteLength(password) : 0
  const withinMaxBytes = !hasValue || byteLength <= BCRYPT_MAX_PASSWORD_BYTES
  const isCommon = hasValue && WEAK_PASSWORD_BLOCKLIST.has(password.trim().toLowerCase())
  const uniqueChars = hasValue ? new Set(password).size : 0
  const hasEnoughVariety = hasValue && uniqueChars >= 4

  const hasLower = /[a-z]/.test(password)
  const hasUpper = /[A-Z]/.test(password)
  const hasDigit = /\d/.test(password)
  const hasSpecial = /[^A-Za-z0-9]/.test(password)
  const classesCount = [hasLower, hasUpper, hasDigit, hasSpecial].filter(Boolean).length

  const words = hasValue ? password.trim().split(/\s+/).filter(Boolean) : []
  const isStrongPassphrase =
    password.length >= 16 && words.length >= 3 && uniqueChars >= 8
  const meetsComplexity = classesCount >= 3 || isStrongPassphrase

  const isValid =
    hasValue &&
    !hasNullByte &&
    !isBlank &&
    meetsMinLength &&
    withinMaxBytes &&
    !isCommon &&
    hasEnoughVariety &&
    meetsComplexity

  let score = 0
  if (hasValue && !isBlank && !hasNullByte) {
    if (meetsMinLength && !isCommon && withinMaxBytes) score += 1
    if (hasEnoughVariety && classesCount >= 2) score += 1
    if (meetsComplexity && meetsMinLength && !isCommon && withinMaxBytes) score += 1
    if (isValid && (password.length >= 16 || classesCount === 4 || isStrongPassphrase)) {
      score += 1
    }
    if (score === 0) score = 1
  }

  return {
    hasValue,
    hasNullByte,
    isBlank,
    meetsMinLength,
    byteLength,
    withinMaxBytes,
    isCommon,
    hasEnoughVariety,
    classesCount,
    isStrongPassphrase,
    meetsComplexity,
    isValid,
    score: Math.min(4, score),
  }
}

const strongPasswordSchema = z
  .string()
  .min(1, 'Password is required.')
  .superRefine((value, ctx) => {
    const rules = evaluatePasswordRules(value)
    if (rules.hasNullByte || rules.isBlank) {
      ctx.addIssue({
        code: 'custom',
        message: 'Password cannot be blank or contain invalid characters.',
      })
      return
    }
    if (!rules.meetsMinLength) {
      ctx.addIssue({
        code: 'custom',
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      })
      return
    }
    if (!rules.withinMaxBytes) {
      ctx.addIssue({
        code: 'custom',
        message: `Password must not exceed ${BCRYPT_MAX_PASSWORD_BYTES} UTF-8 bytes.`,
      })
      return
    }
    if (rules.isCommon) {
      ctx.addIssue({
        code: 'custom',
        message: 'Password is too common. Choose a stronger password or passphrase.',
      })
      return
    }
    if (!rules.hasEnoughVariety) {
      ctx.addIssue({
        code: 'custom',
        message: 'Password is too repetitive. Include more varied characters.',
      })
      return
    }
    if (!rules.meetsComplexity) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Include at least 3 of: uppercase, lowercase, number, and symbol (or use a 16+ char multi-word passphrase).',
      })
    }
  })

/**
 * Login validation aligned with backend validateLoginInput.
 */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.'),
})

/**
 * Registration validation aligned with backend validateRegistrationInput.
 */
export const registerSchema = z
  .object({
    name: z
      .string()
      .refine((value) => !/[\0\r\n]/.test(value), {
        message: 'Full name contains invalid control characters.',
      })
      .transform((value) => value.trim())
      .refine((value) => value.length >= 1, {
        message: 'Full name is required.',
      })
      .refine((value) => value.length >= MIN_NAME_LENGTH, {
        message: `Full name must be at least ${MIN_NAME_LENGTH} characters long.`,
      })
      .refine((value) => value.length <= MAX_NAME_LENGTH, {
        message: `Full name must not exceed ${MAX_NAME_LENGTH} characters.`,
      }),
    email: emailSchema,
    password: strongPasswordSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  })

export const profileUpdateSchema = z.object({
  name: z
    .string()
    .refine((value) => !/[\0\r\n]/.test(value), {
      message: 'Full name contains invalid control characters.',
    })
    .transform((value) => value.trim())
    .refine((value) => value.length >= MIN_NAME_LENGTH, {
      message: `Full name must be at least ${MIN_NAME_LENGTH} characters long.`,
    })
    .refine((value) => value.length <= MAX_NAME_LENGTH, {
      message: `Full name must not exceed ${MAX_NAME_LENGTH} characters.`,
    }),
})

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required.'),
    newPassword: strongPasswordSchema,
    confirmPassword: z
      .string()
      .min(1, 'Please confirm your new password.'),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword && data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Passwords do not match.',
      })
    }

    if (data.currentPassword && data.currentPassword === data.newPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['newPassword'],
        message: 'New password must be different from your current password.',
      })
    }
  })

/**
 * Forgot password validation aligned with backend validateForgotPasswordInput.
 */
export const forgotPasswordSchema = z.object({
  email: emailSchema,
})

/**
 * OTP verification validation aligned with backend validateVerifyOtpInput.
 * Preserves leading zeroes and requires exactly 6 numerical digits.
 */
export const verifyOtpSchema = z.object({
  otp: z
    .string()
    .min(1, 'Enter the 6-digit verification code.')
    .refine((value) => OTP_FORMAT_REGEX.test(value), {
      message: 'Verification code must be exactly 6 numerical digits.',
    }),
})

/**
 * Reset password validation aligned with backend validateResetPasswordInput.
 * Note: resetToken is attached during Phase 6 real API submission.
 */
export const resetPasswordSchema = z
  .object({
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, 'Please confirm your new password.'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  })

/**
 * First-time password creation schema for Google-only accounts (no current password).
 */
export const createPasswordSchema = z
  .object({
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, 'Please confirm your new password.'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  })

/**
 * Password confirmation schema for connecting or disconnecting Google.
 */
export const confirmCurrentPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
})

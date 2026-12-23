import { REGEXP_ONLY_DIGITS } from 'input-otp'
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from '@/components/ui/input-otp'
import { PASSWORD_RESET_CONSTANTS } from '@/validations/auth.schema'
import { cn } from '@/lib/utils'

const SLOT_INDICES = Array.from(
  { length: PASSWORD_RESET_CONSTANTS.OTP_LENGTH },
  (_, i) => i
)

export const OtpInput = ({
  id = 'verify-otp-input',
  value,
  onChange,
  onBlur,
  disabled = false,
  invalid = false,
  describedBy,
  autoFocus = true,
}) => {
  const handlePaste = (event) => {
    const raw = event.clipboardData?.getData('text') || ''
    if (!raw) return
    const digitsOnly = raw.replace(/\D/g, '').slice(0, PASSWORD_RESET_CONSTANTS.OTP_LENGTH)
    if (digitsOnly !== raw) {
      event.preventDefault()
      onChange?.(digitsOnly)
    }
  }

  return (
    <InputOTP
      id={id}
      maxLength={PASSWORD_RESET_CONSTANTS.OTP_LENGTH}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      autoComplete="one-time-code"
      autoFocus={autoFocus}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      onPaste={handlePaste}
      disabled={disabled}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      aria-label="6-digit verification code"
      containerClassName="w-full justify-center"
    >
      <InputOTPGroup className="grid w-full grid-cols-6 gap-1.5 rounded-none sm:gap-2.5 has-aria-invalid:ring-0">
        {SLOT_INDICES.map((index) => (
          <InputOTPSlot
            key={index}
            index={index}
            aria-invalid={invalid}
            className={cn(
              'dm-auth-otp-slot h-12 w-full rounded-xl border text-lg font-semibold first:rounded-xl first:border last:rounded-xl sm:h-[54px] sm:text-xl'
            )}
          />
        ))}
      </InputOTPGroup>
    </InputOTP>
  )
}

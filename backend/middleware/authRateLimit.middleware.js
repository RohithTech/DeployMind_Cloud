import { rateLimit, ipKeyGenerator } from "express-rate-limit";

const normalizeEmailKey = (req) => {
    const rawEmail = req.body && typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (rawEmail && rawEmail.length <= 254) {
        return `email:${rawEmail}`;
    }
    return `ip:${ipKeyGenerator(req.ip || "unknown")}`;
};

const createLimiter = ({ windowMs, max, message, keyGenerator }) =>
    rateLimit({
        windowMs,
        max,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        ...(keyGenerator ? { keyGenerator } : {}),
        handler: (_req, res) =>
            res.status(429).json({
                success: false,
                code: "RATE_LIMIT_EXCEEDED",
                message
            })
    });

export const createAuthRateLimiters = (overrides = {}) => {
    const windowMs = overrides.windowMs || 15 * 60 * 1000;
    const hourWindowMs = overrides.hourWindowMs || 60 * 60 * 1000;

    // Shared email-keyed hourly limiter across forgot-password and resend-otp
    // so callers cannot bypass the 5/hour/email cap by alternating endpoints.
    // This counter is completely independent of OTP document expiry/deletion.
    const otpRequestEmailRateLimiter = createLimiter({
        windowMs: overrides.otpRequestEmailWindowMs || hourWindowMs,
        max: overrides.otpRequestEmailMax || 5,
        keyGenerator: normalizeEmailKey,
        message: "Too many password reset requests for this email. Please try again later."
    });

    const otpRequestIpRateLimiter = createLimiter({
        windowMs: overrides.otpRequestIpWindowMs || windowMs,
        max: overrides.otpRequestIpMax || 20,
        message: "Too many password reset requests. Please try again later."
    });

    const verifyOtpIpRateLimiter = createLimiter({
        windowMs: overrides.verifyOtpIpWindowMs || windowMs,
        max: overrides.verifyOtpIpMax || 30,
        message: "Too many OTP verification attempts. Please try again later."
    });

    const verifyOtpEmailRateLimiter = createLimiter({
        windowMs: overrides.verifyOtpEmailWindowMs || windowMs,
        max: overrides.verifyOtpEmailMax || 15,
        keyGenerator: normalizeEmailKey,
        message: "Too many OTP verification attempts for this email. Please try again later."
    });

    return {
        registerRateLimiter: createLimiter({
            windowMs: overrides.registerWindowMs || windowMs,
            max: overrides.registerMax || 10,
            message: "Too many registration attempts. Please try again later."
        }),
        loginRateLimiter: createLimiter({
            windowMs: overrides.loginWindowMs || windowMs,
            max: overrides.loginMax || 10,
            message: "Too many login attempts. Please try again later."
        }),
        refreshRateLimiter: createLimiter({
            windowMs: overrides.refreshWindowMs || windowMs,
            max: overrides.refreshMax || 30,
            message: "Too many token refresh requests. Please try again later."
        }),
        passwordChangeRateLimiter: createLimiter({
            windowMs: overrides.passwordChangeWindowMs || windowMs,
            max: overrides.passwordChangeMax || 5,
            message: "Too many password change attempts. Please try again later."
        }),
        forgotPasswordRateLimiter: [otpRequestIpRateLimiter, otpRequestEmailRateLimiter],
        resendOtpRateLimiter: [otpRequestIpRateLimiter, otpRequestEmailRateLimiter],
        verifyOtpRateLimiter: [verifyOtpIpRateLimiter, verifyOtpEmailRateLimiter],
        resetPasswordRateLimiter: createLimiter({
            windowMs: overrides.resetPasswordWindowMs || windowMs,
            max: overrides.resetPasswordMax || 10,
            message: "Too many password reset attempts. Please try again later."
        }),
        googleOAuthStartRateLimiter: createLimiter({
            windowMs: overrides.googleOAuthStartWindowMs || windowMs,
            max: overrides.googleOAuthStartMax || 20,
            message: "Too many Google sign-in attempts. Please try again later."
        }),
        googleOAuthCallbackRateLimiter: createLimiter({
            windowMs: overrides.googleOAuthCallbackWindowMs || windowMs,
            max: overrides.googleOAuthCallbackMax || 30,
            message: "Too many Google sign-in callback requests. Please try again later."
        })
    };
};

const defaultLimiters = createAuthRateLimiters();

export const registerRateLimiter = defaultLimiters.registerRateLimiter;
export const loginRateLimiter = defaultLimiters.loginRateLimiter;
export const refreshRateLimiter = defaultLimiters.refreshRateLimiter;
export const passwordChangeRateLimiter = defaultLimiters.passwordChangeRateLimiter;
export const forgotPasswordRateLimiter = defaultLimiters.forgotPasswordRateLimiter;
export const resendOtpRateLimiter = defaultLimiters.resendOtpRateLimiter;
export const verifyOtpRateLimiter = defaultLimiters.verifyOtpRateLimiter;
export const resetPasswordRateLimiter = defaultLimiters.resetPasswordRateLimiter;
export const googleOAuthStartRateLimiter = defaultLimiters.googleOAuthStartRateLimiter;
export const googleOAuthCallbackRateLimiter = defaultLimiters.googleOAuthCallbackRateLimiter;

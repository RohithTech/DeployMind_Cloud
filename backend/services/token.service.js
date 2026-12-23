import crypto from "node:crypto";
import jwt from "jsonwebtoken";

import { ValidationError } from "../utils/fileValidator.js";

export const REFRESH_COOKIE_NAME = "deploymind_refresh_token";
const DEFAULT_ACCESS_EXPIRES_IN = "15m";
const DEFAULT_REFRESH_EXPIRES_DAYS = 7;
const DEFAULT_BCRYPT_SALT_ROUNDS = 12;
const DEFAULT_JWT_ISSUER = "deploymind";
const DEFAULT_JWT_AUDIENCE = "deploymind-client";
const DEFAULT_OTP_EXPIRY_SECONDS = 60;
const DEFAULT_OTP_MAX_ATTEMPTS = 5;
const DEFAULT_OTP_RESEND_COOLDOWN_SECONDS = 60;
const DEFAULT_RESET_TOKEN_EXPIRY_SECONDS = 300;

const parseBoundedInt = (raw, fallback, min, max) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
        return fallback;
    }
    return parsed;
};

export const getAuthConfig = () => {
    const accessSecret = process.env.JWT_ACCESS_SECRET
        ? process.env.JWT_ACCESS_SECRET.trim()
        : "";

    if (!accessSecret) {
        throw new ValidationError(
            "Authentication configuration error: JWT_ACCESS_SECRET is missing.",
            500,
            "MISSING_AUTH_CONFIG"
        );
    }

    if (process.env.NODE_ENV === "production" && accessSecret.length < 32) {
        throw new ValidationError(
            "Authentication configuration error: JWT_ACCESS_SECRET must be at least 32 characters in production.",
            500,
            "WEAK_AUTH_CONFIG"
        );
    }

    const accessExpiresIn = process.env.JWT_ACCESS_EXPIRES_IN
        ? process.env.JWT_ACCESS_EXPIRES_IN.trim()
        : DEFAULT_ACCESS_EXPIRES_IN;
    const refreshExpiresDays = parseBoundedInt(
        process.env.REFRESH_TOKEN_EXPIRES_DAYS,
        DEFAULT_REFRESH_EXPIRES_DAYS,
        1,
        90
    );
    const bcryptSaltRounds = parseBoundedInt(
        process.env.BCRYPT_SALT_ROUNDS,
        DEFAULT_BCRYPT_SALT_ROUNDS,
        10,
        14
    );
    const issuer = process.env.JWT_ISSUER
        ? process.env.JWT_ISSUER.trim()
        : DEFAULT_JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE
        ? process.env.JWT_AUDIENCE.trim()
        : DEFAULT_JWT_AUDIENCE;

    return {
        accessSecret,
        accessExpiresIn,
        refreshExpiresDays,
        refreshExpiresMs: refreshExpiresDays * 24 * 60 * 60 * 1000,
        bcryptSaltRounds,
        issuer,
        audience
    };
};

export const generateSessionId = () => crypto.randomUUID();
export const generateTokenFamilyId = () => crypto.randomUUID();

export const generateOpaqueRefreshToken = () =>
    crypto.randomBytes(48).toString("base64url");

export const hashRefreshToken = (rawToken) => {
    if (typeof rawToken !== "string" || !rawToken.trim()) {
        return null;
    }
    return crypto.createHash("sha256").update(rawToken).digest("hex");
};

export const signAccessToken = ({ userId, sessionId, tokenVersion, role }) => {
    const config = getAuthConfig();

    return jwt.sign(
        {
            sid: sessionId,
            tv: tokenVersion,
            role
        },
        config.accessSecret,
        {
            algorithm: "HS256",
            subject: String(userId),
            expiresIn: config.accessExpiresIn,
            issuer: config.issuer,
            audience: config.audience,
            jwtid: crypto.randomUUID()
        }
    );
};

export const verifyAccessToken = (token) => {
    const config = getAuthConfig();

    let decoded;
    try {
        decoded = jwt.verify(token, config.accessSecret, {
            algorithms: ["HS256"],
            issuer: config.issuer,
            audience: config.audience
        });
    } catch (error) {
        if (error && error.name === "TokenExpiredError") {
            throw new ValidationError(
                "Access token has expired. Please refresh or log in again.",
                401,
                "TOKEN_EXPIRED"
            );
        }
        throw new ValidationError(
            "Invalid access token.",
            401,
            "INVALID_ACCESS_TOKEN"
        );
    }

    if (
        !decoded ||
        typeof decoded !== "object" ||
        typeof decoded.sub !== "string" ||
        !decoded.sub.trim() ||
        typeof decoded.sid !== "string" ||
        !decoded.sid.trim() ||
        typeof decoded.tv !== "number" ||
        !Number.isInteger(decoded.tv) ||
        decoded.tv < 0
    ) {
        throw new ValidationError(
            "Access token payload is missing required claims.",
            401,
            "INVALID_ACCESS_TOKEN"
        );
    }

    return decoded;
};

export const getRefreshCookieOptions = (expiresAt = null) => {
    const isProduction = process.env.NODE_ENV === "production";
    const configuredSameSite = process.env.COOKIE_SAMESITE
        ? process.env.COOKIE_SAMESITE.trim().toLowerCase()
        : null;

    const sameSite = configuredSameSite && ["lax", "strict", "none"].includes(configuredSameSite)
        ? configuredSameSite
        : "lax";

    const options = {
        httpOnly: true,
        secure: isProduction || sameSite === "none",
        sameSite,
        path: "/api/auth"
    };

    if (expiresAt instanceof Date) {
        options.expires = expiresAt;
        options.maxAge = Math.max(0, expiresAt.getTime() - Date.now());
    }

    return options;
};

export const setRefreshTokenCookie = (res, rawToken, expiresAt) => {
    res.cookie(REFRESH_COOKIE_NAME, rawToken, getRefreshCookieOptions(expiresAt));
};

export const clearRefreshTokenCookie = (res) => {
    res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
};

export const getTrustedOrigins = () => {
    const rawOrigins = [
        process.env.CLIENT_URL,
        process.env.ADMIN_URL,
        ...(process.env.TRUSTED_ORIGINS ? process.env.TRUSTED_ORIGINS.split(",") : [])
    ];

    return rawOrigins
        .filter((origin) => typeof origin === "string" && origin.trim())
        .map((origin) => {
            try {
                return new URL(origin.trim()).origin;
            } catch {
                return origin.trim().replace(/\/+$/, "");
            }
        });
};

export const isTrustedOrigin = (originHeader) => {
    if (typeof originHeader !== "string" || !originHeader.trim()) {
        return false;
    }

    let normalizedOrigin;
    try {
        normalizedOrigin = new URL(originHeader.trim()).origin;
    } catch {
        return false;
    }

    const trusted = getTrustedOrigins();
    if (trusted.includes(normalizedOrigin)) {
        return true;
    }

    if (
        process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)
    ) {
        return true;
    }

    return false;
};

export const getPasswordResetConfig = () => {
    const otpHashSecret = process.env.OTP_HASH_SECRET
        ? process.env.OTP_HASH_SECRET.trim()
        : "";

    if (!otpHashSecret) {
        throw new ValidationError(
            "Password reset configuration error: OTP_HASH_SECRET is missing.",
            500,
            "MISSING_OTP_CONFIG"
        );
    }

    if (process.env.NODE_ENV === "production" && otpHashSecret.length < 32) {
        throw new ValidationError(
            "Password reset configuration error: OTP_HASH_SECRET must be at least 32 characters in production.",
            500,
            "WEAK_OTP_CONFIG"
        );
    }

    const otpExpirySeconds = parseBoundedInt(
        process.env.OTP_EXPIRY_SECONDS,
        DEFAULT_OTP_EXPIRY_SECONDS,
        30,
        600
    );
    const otpMaxAttempts = parseBoundedInt(
        process.env.OTP_MAX_ATTEMPTS,
        DEFAULT_OTP_MAX_ATTEMPTS,
        1,
        10
    );
    const otpResendCooldownSeconds = parseBoundedInt(
        process.env.OTP_RESEND_COOLDOWN_SECONDS,
        DEFAULT_OTP_RESEND_COOLDOWN_SECONDS,
        10,
        300
    );
    const resetTokenExpirySeconds = parseBoundedInt(
        process.env.PASSWORD_RESET_TOKEN_EXPIRY_SECONDS,
        DEFAULT_RESET_TOKEN_EXPIRY_SECONDS,
        60,
        1800
    );

    return {
        otpHashSecret,
        otpExpirySeconds,
        otpExpiryMs: otpExpirySeconds * 1000,
        otpMaxAttempts,
        otpResendCooldownSeconds,
        otpResendCooldownMs: otpResendCooldownSeconds * 1000,
        resetTokenExpirySeconds,
        resetTokenExpiryMs: resetTokenExpirySeconds * 1000
    };
};

export const generateChallengeId = () => crypto.randomUUID();

export const generateSixDigitOtp = () => crypto.randomInt(100000, 1000000).toString();

export const generateOpaqueResetToken = () => crypto.randomBytes(32).toString("hex");

export const hashOtp = ({ userId, challengeId, otp, secret }) => {
    if (!secret || typeof secret !== "string") {
        throw new ValidationError(
            "Password reset configuration error: OTP_HASH_SECRET is missing.",
            500,
            "MISSING_OTP_CONFIG"
        );
    }
    const bindingPayload = `${String(userId)}:${String(challengeId)}:${String(otp)}`;
    return crypto.createHmac("sha256", secret).update(bindingPayload).digest("hex");
};

export const hashResetToken = (rawToken) => {
    if (typeof rawToken !== "string" || !rawToken.trim()) {
        return null;
    }
    return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
};

export const timingSafeHashEqual = (hashA, hashB) => {
    if (typeof hashA !== "string" || typeof hashB !== "string") {
        return false;
    }
    const bufA = Buffer.from(hashA, "hex");
    const bufB = Buffer.from(hashB, "hex");
    if (bufA.length === 0 || bufA.length !== bufB.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
};

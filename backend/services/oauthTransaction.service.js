import crypto from "node:crypto";

import {
    getRedisProducerConnection,
    pingRedis
} from "../config/redis.js";
import { ValidationError } from "../utils/fileValidator.js";

export const OAUTH_TX_NAMESPACE = "deploymind:oauth:google:tx:";
export const SECURITY_GRANT_NAMESPACE = "deploymind:oauth:google:grant:";
export const OAUTH_TRANSACTION_TTL_SECONDS = 300;
export const OAUTH_TRANSACTION_TTL_MS = OAUTH_TRANSACTION_TTL_SECONDS * 1000;
export const GOOGLE_OAUTH_BINDING_COOKIE_NAME = "deploymind_oauth_google_binding";
export const GOOGLE_OAUTH_COOKIE_PATH = "/api/auth/google";
export const SECURITY_GRANT_COOKIE_NAME = "deploymind_security_grant";
export const SECURITY_GRANT_COOKIE_PATH = "/api/auth";
export const OAUTH_PURPOSES = Object.freeze(["login", "create_password", "connect_google"]);
const DEFAULT_RETURN_PATH = "/dashboard";

// Atomic compare-and-delete Lua script for OAuth transactions:
// - Returns nil if missing/expired
// - Returns "BINDING_MISMATCH" WITHOUT deleting if the caller's cookie hash does not match
// - Atomically deletes and returns the transaction JSON on exact match (single-use)
const CONSUME_TRANSACTION_LUA = `
local raw = redis.call("GET", KEYS[1])
if not raw then
  return nil
end
local ok, parsed = pcall(cjson.decode, raw)
if not ok or type(parsed) ~= "table" then
  redis.call("DEL", KEYS[1])
  return "CORRUPT"
end
if parsed.bindingHash ~= ARGV[1] then
  return "BINDING_MISMATCH"
end
redis.call("DEL", KEYS[1])
return raw
`;

// Atomic compare-and-delete Lua script for single-use, purpose/user/session-bound security grants:
const CONSUME_SECURITY_GRANT_LUA = `
local raw = redis.call("GET", KEYS[1])
if not raw then
  return nil
end
local ok, parsed = pcall(cjson.decode, raw)
if not ok or type(parsed) ~= "table" then
  redis.call("DEL", KEYS[1])
  return "CORRUPT"
end
if parsed.purpose ~= ARGV[1] or parsed.userId ~= ARGV[2] or parsed.sessionId ~= ARGV[3] then
  return "GRANT_MISMATCH"
end
redis.call("DEL", KEYS[1])
return raw
`;

const sha256Hex = (value) =>
    crypto.createHash("sha256").update(value).digest("hex");

const timingSafeHexEqual = (a, b) => {
    if (typeof a !== "string" || typeof b !== "string") {
        return false;
    }
    const bufA = Buffer.from(a, "hex");
    const bufB = Buffer.from(b, "hex");
    if (bufA.length === 0 || bufA.length !== bufB.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
};

const buildTransactionKey = (stateHash) => `${OAUTH_TX_NAMESPACE}${stateHash}`;
const buildSecurityGrantKey = (grantHash) => `${SECURITY_GRANT_NAMESPACE}${grantHash}`;

/**
 * Validates and normalizes an optional frontend return path.
 * Strictly blocks open redirects (absolute URLs, protocol-relative //, backslashes,
 * control characters, and /api/ routes).
 */
export const sanitizeOAuthReturnPath = (rawPath) => {
    if (typeof rawPath !== "string") {
        return DEFAULT_RETURN_PATH;
    }

    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.length > 512) {
        return DEFAULT_RETURN_PATH;
    }

    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
        return DEFAULT_RETURN_PATH;
    }

    if (/[\0-\x1F\x7F]/.test(trimmed)) {
        return DEFAULT_RETURN_PATH;
    }

    if (/^\/api(\/|$)/i.test(trimmed)) {
        return DEFAULT_RETURN_PATH;
    }

    return trimmed;
};

/**
 * Environment-aware cookie options for the temporary OAuth browser-binding cookie.
 */
export const getGoogleOAuthBindingCookieOptions = ({ includeMaxAge = true } = {}) => {
    const options = {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: GOOGLE_OAUTH_COOKIE_PATH
    };

    if (includeMaxAge) {
        options.maxAge = OAUTH_TRANSACTION_TTL_MS;
    }

    return options;
};

export const setGoogleOAuthBindingCookie = (res, bindingToken) => {
    res.cookie(
        GOOGLE_OAUTH_BINDING_COOKIE_NAME,
        bindingToken,
        getGoogleOAuthBindingCookieOptions({ includeMaxAge: true })
    );
};

export const clearGoogleOAuthBindingCookie = (res) => {
    res.clearCookie(
        GOOGLE_OAUTH_BINDING_COOKIE_NAME,
        getGoogleOAuthBindingCookieOptions({ includeMaxAge: false })
    );
};

/**
 * Environment-aware cookie options for the single-use reauthentication grant cookie.
 * Stored as HttpOnly cookie so grants NEVER appear in URL query params or browser history.
 */
export const getSecurityGrantCookieOptions = ({ includeMaxAge = true } = {}) => {
    const options = {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: SECURITY_GRANT_COOKIE_PATH
    };

    if (includeMaxAge) {
        options.maxAge = OAUTH_TRANSACTION_TTL_MS;
    }

    return options;
};

export const setSecurityGrantCookie = (res, grantToken) => {
    res.cookie(
        SECURITY_GRANT_COOKIE_NAME,
        grantToken,
        getSecurityGrantCookieOptions({ includeMaxAge: true })
    );
};

export const clearSecurityGrantCookie = (res) => {
    res.clearCookie(
        SECURITY_GRANT_COOKIE_NAME,
        getSecurityGrantCookieOptions({ includeMaxAge: false })
    );
};

const resolveRedisClient = async (redisClientOverride = null) => {
    try {
        const client = redisClientOverride || getRedisProducerConnection();
        const ping = await pingRedis(client, 3000);
        if (ping !== "PONG") {
            throw new Error("Redis PING failed");
        }
        return client;
    } catch {
        throw new ValidationError(
            "Google authentication is temporarily unavailable.",
            503,
            "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    }
};

export const ensureOAuthRedisAvailable = async (redisClientOverride = null) => {
    await resolveRedisClient(redisClientOverride);
    return true;
};

/**
 * Creates a cryptographically secure, short-lived OAuth transaction in Redis.
 * Supports purpose ("login" | "create_password" | "connect_google") and optional
 * userId/sessionId binding for authenticated security flows.
 */
export const createOAuthTransaction = async ({
    returnPath,
    purpose = "login",
    userId = null,
    sessionId = null,
    redisClient = null
} = {}) => {
    const safePurpose = OAUTH_PURPOSES.includes(purpose) ? purpose : "login";
    if (safePurpose !== "login" && (!userId || !sessionId)) {
        throw new ValidationError(
            "Authenticated user and session binding are required for this action.",
            400,
            "INVALID_OAUTH_TRANSACTION"
        );
    }

    const client = await resolveRedisClient(redisClient);

    const state = crypto.randomBytes(32).toString("base64url");
    const bindingToken = crypto.randomBytes(32).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const nonce = crypto.randomBytes(32).toString("base64url");
    const stateHash = sha256Hex(state);
    const bindingHash = sha256Hex(bindingToken);
    const safeReturnPath = sanitizeOAuthReturnPath(returnPath);
    const createdAt = new Date().toISOString();

    const key = buildTransactionKey(stateHash);
    const payload = JSON.stringify({
        stateHash,
        codeVerifier,
        nonce,
        bindingHash,
        returnPath: safeReturnPath,
        purpose: safePurpose,
        userId: userId ? String(userId) : null,
        sessionId: sessionId ? String(sessionId) : null,
        createdAt
    });

    let stored;
    try {
        stored = await client.set(key, payload, "EX", OAUTH_TRANSACTION_TTL_SECONDS, "NX");
    } catch {
        throw new ValidationError(
            "Google authentication is temporarily unavailable.",
            503,
            "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    }

    if (stored !== "OK") {
        throw new ValidationError(
            "Unable to initialize Google authentication transaction.",
            503,
            "OAUTH_TRANSACTION_ERROR"
        );
    }

    return {
        state,
        bindingToken,
        codeVerifier,
        nonce,
        returnPath: safeReturnPath,
        purpose: safePurpose,
        userId: userId ? String(userId) : null,
        sessionId: sessionId ? String(sessionId) : null,
        expiresIn: OAUTH_TRANSACTION_TTL_SECONDS
    };
};

/**
 * Atomically validates browser binding and consumes a single-use OAuth transaction.
 */
export const consumeOAuthTransaction = async ({
    state,
    bindingToken,
    redisClient = null
} = {}) => {
    if (
        typeof state !== "string" ||
        !state.trim() ||
        state.length > 256 ||
        typeof bindingToken !== "string" ||
        !bindingToken.trim() ||
        bindingToken.length > 256
    ) {
        throw new ValidationError(
            "Invalid or expired Google authentication state.",
            400,
            "INVALID_OAUTH_STATE"
        );
    }

    const client = await resolveRedisClient(redisClient);
    const stateHash = sha256Hex(state.trim());
    const bindingHash = sha256Hex(bindingToken.trim());
    const key = buildTransactionKey(stateHash);

    let raw;
    try {
        raw = await client.eval(CONSUME_TRANSACTION_LUA, 1, key, bindingHash);
    } catch {
        throw new ValidationError(
            "Google authentication is temporarily unavailable.",
            503,
            "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    }

    if (!raw || raw === "CORRUPT") {
        throw new ValidationError(
            "Invalid or expired Google authentication state.",
            400,
            "INVALID_OAUTH_STATE"
        );
    }

    if (raw === "BINDING_MISMATCH") {
        throw new ValidationError(
            "Google authentication browser verification failed.",
            400,
            "OAUTH_BINDING_MISMATCH"
        );
    }

    let tx;
    try {
        tx = JSON.parse(raw);
    } catch {
        throw new ValidationError(
            "Invalid or expired Google authentication state.",
            400,
            "INVALID_OAUTH_STATE"
        );
    }

    if (
        !tx ||
        typeof tx !== "object" ||
        !timingSafeHexEqual(tx.stateHash, stateHash) ||
        !timingSafeHexEqual(tx.bindingHash, bindingHash) ||
        typeof tx.codeVerifier !== "string" ||
        !tx.codeVerifier ||
        typeof tx.nonce !== "string" ||
        !tx.nonce
    ) {
        throw new ValidationError(
            "Invalid or expired Google authentication state.",
            400,
            "INVALID_OAUTH_STATE"
        );
    }

    const createdAtMs = Date.parse(tx.createdAt);
    if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > OAUTH_TRANSACTION_TTL_MS) {
        throw new ValidationError(
            "Google authentication session has expired. Please try again.",
            400,
            "OAUTH_STATE_EXPIRED"
        );
    }

    const safePurpose = OAUTH_PURPOSES.includes(tx.purpose) ? tx.purpose : "login";

    return {
        codeVerifier: tx.codeVerifier,
        nonce: tx.nonce,
        returnPath: sanitizeOAuthReturnPath(tx.returnPath),
        purpose: safePurpose,
        userId: typeof tx.userId === "string" ? tx.userId : null,
        sessionId: typeof tx.sessionId === "string" ? tx.sessionId : null,
        createdAt: tx.createdAt
    };
};

/**
 * Issues a short-lived, single-use, purpose/user/session-bound verification grant in Redis.
 */
export const createSecurityGrant = async ({
    purpose,
    userId,
    sessionId,
    redisClient = null
} = {}) => {
    if (!purpose || !userId || !sessionId) {
        throw new ValidationError(
            "Cannot issue security verification grant without binding details.",
            400,
            "INVALID_SECURITY_GRANT"
        );
    }

    const client = await resolveRedisClient(redisClient);
    const grantToken = crypto.randomBytes(32).toString("base64url");
    const grantHash = sha256Hex(grantToken);
    const key = buildSecurityGrantKey(grantHash);
    const createdAt = new Date().toISOString();

    const payload = JSON.stringify({
        grantHash,
        purpose: String(purpose),
        userId: String(userId),
        sessionId: String(sessionId),
        createdAt
    });

    let stored;
    try {
        stored = await client.set(key, payload, "EX", OAUTH_TRANSACTION_TTL_SECONDS, "NX");
    } catch {
        throw new ValidationError(
            "Security verification is temporarily unavailable.",
            503,
            "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    }

    if (stored !== "OK") {
        throw new ValidationError(
            "Unable to issue security verification grant.",
            503,
            "SECURITY_GRANT_ERROR"
        );
    }

    return {
        grantToken,
        expiresIn: OAUTH_TRANSACTION_TTL_SECONDS
    };
};

/**
 * Atomically verifies purpose, userId, and sessionId, then consumes the grant (single-use).
 */
export const consumeSecurityGrant = async ({
    grantToken,
    expectedPurpose,
    expectedUserId,
    expectedSessionId,
    redisClient = null
} = {}) => {
    if (
        typeof grantToken !== "string" ||
        !grantToken.trim() ||
        grantToken.length > 256
    ) {
        throw new ValidationError(
            "Fresh Google reauthentication is required before creating a password.",
            403,
            "SECURITY_GRANT_REQUIRED"
        );
    }

    const client = await resolveRedisClient(redisClient);
    const grantHash = sha256Hex(grantToken.trim());
    const key = buildSecurityGrantKey(grantHash);

    let raw;
    try {
        raw = await client.eval(
            CONSUME_SECURITY_GRANT_LUA,
            1,
            key,
            String(expectedPurpose),
            String(expectedUserId),
            String(expectedSessionId)
        );
    } catch {
        throw new ValidationError(
            "Security verification is temporarily unavailable.",
            503,
            "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    }

    if (!raw || raw === "CORRUPT") {
        throw new ValidationError(
            "Reauthentication has expired or was already used. Please verify with Google again.",
            403,
            "SECURITY_GRANT_INVALID"
        );
    }

    if (raw === "GRANT_MISMATCH") {
        throw new ValidationError(
            "Security verification does not match your current session.",
            403,
            "SECURITY_GRANT_MISMATCH"
        );
    }

    let grant;
    try {
        grant = JSON.parse(raw);
    } catch {
        throw new ValidationError(
            "Invalid security verification grant.",
            403,
            "SECURITY_GRANT_INVALID"
        );
    }

    const createdAtMs = Date.parse(grant.createdAt);
    if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > OAUTH_TRANSACTION_TTL_MS) {
        throw new ValidationError(
            "Reauthentication grant has expired. Please verify with Google again.",
            403,
            "SECURITY_GRANT_EXPIRED"
        );
    }

    return grant;
};

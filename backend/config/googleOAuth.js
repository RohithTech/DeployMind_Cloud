import crypto from "node:crypto";
import { OAuth2Client } from "google-auth-library";

import { ValidationError } from "../utils/fileValidator.js";

/**
 * Minimum OpenID Connect scopes required for DeployMind sign-in.
 * Kept strictly least-privilege: no Drive, Gmail, Calendar, or offline refresh scopes.
 */
export const GOOGLE_OAUTH_SCOPES = Object.freeze([
    "openid",
    "email",
    "profile"
]);

const PLACEHOLDER_PATTERN = /^your_.*_here$/i;
const GOOGLE_CLIENT_ID_SUFFIX = ".apps.googleusercontent.com";

let cachedOAuthClient = null;
let cachedConfigKey = null;

const readTrimmedEnv = (name) => {
    const raw = process.env[name];
    return typeof raw === "string" ? raw.trim() : "";
};

const isPlaceholderValue = (value) =>
    !value || PLACEHOLDER_PATTERN.test(value);

/**
 * Returns true only when GOOGLE_AUTH_ENABLED is explicitly set to "true".
 * Defaults to false so missing credentials never disrupt normal email/password auth.
 */
export const isGoogleAuthEnabled = () =>
    readTrimmedEnv("GOOGLE_AUTH_ENABLED").toLowerCase() === "true";

/**
 * Validates GOOGLE_REDIRECT_URI safely without echoing any sensitive URL query parts.
 * - Requires http:// or https://
 * - Restricts http:// strictly to localhost/127.0.0.1/::1 outside production
 * - Rejects embedded credentials, query strings, and URL fragments
 */
export const validateGoogleOAuthRedirectUri = (redirectUri) => {
    if (isPlaceholderValue(redirectUri)) {
        return "GOOGLE_REDIRECT_URI is missing or still set to a placeholder.";
    }

    let parsed;
    try {
        parsed = new URL(redirectUri);
    } catch {
        return "GOOGLE_REDIRECT_URI must be a valid absolute URL.";
    }

    if (parsed.username || parsed.password) {
        return "GOOGLE_REDIRECT_URI must not contain embedded credentials.";
    }

    if (parsed.search || parsed.hash) {
        return "GOOGLE_REDIRECT_URI must not contain query parameters or fragments.";
    }

    const isProduction = process.env.NODE_ENV === "production";
    if (parsed.protocol === "https:") {
        return null;
    }

    if (parsed.protocol === "http:") {
        const hostname = parsed.hostname.toLowerCase();
        const isLocalhost =
            hostname === "localhost" ||
            hostname === "127.0.0.1" ||
            hostname === "::1" ||
            hostname === "[::1]";

        if (!isProduction && isLocalhost) {
            return null;
        }

        return isProduction
            ? "GOOGLE_REDIRECT_URI must use https:// in production."
            : "Unencrypted http:// GOOGLE_REDIRECT_URI is restricted to localhost outside production.";
    }

    return "GOOGLE_REDIRECT_URI must use https:// (or http:// on localhost in development).";
};

/**
 * Reads and validates Google OAuth environment configuration.
 * - When disabled: returns { enabled: false } cleanly with zero errors.
 * - When enabled: validates all required variables and throws ValidationError
 *   listing only variable names (never credential values).
 */
export const getGoogleOAuthConfig = () => {
    if (!isGoogleAuthEnabled()) {
        return { enabled: false };
    }

    const clientId = readTrimmedEnv("GOOGLE_CLIENT_ID");
    const clientSecret = readTrimmedEnv("GOOGLE_CLIENT_SECRET");
    const redirectUri = readTrimmedEnv("GOOGLE_REDIRECT_URI");

    const issues = [];

    if (isPlaceholderValue(clientId)) {
        issues.push("GOOGLE_CLIENT_ID is missing or still set to a placeholder.");
    } else if (!clientId.endsWith(GOOGLE_CLIENT_ID_SUFFIX)) {
        issues.push("GOOGLE_CLIENT_ID does not match the expected Google Web Client ID format.");
    }

    if (isPlaceholderValue(clientSecret)) {
        issues.push("GOOGLE_CLIENT_SECRET is missing or still set to a placeholder.");
    }

    const redirectIssue = validateGoogleOAuthRedirectUri(redirectUri);
    if (redirectIssue) {
        issues.push(redirectIssue);
    }

    if (issues.length > 0) {
        throw new ValidationError(
            `Google OAuth configuration error: ${issues.join(" ")}`,
            500,
            "GOOGLE_OAUTH_CONFIG_INVALID"
        );
    }

    return {
        enabled: true,
        clientId,
        clientSecret,
        redirectUri,
        scopes: GOOGLE_OAUTH_SCOPES
    };
};

/**
 * Creates a fresh official google-auth-library OAuth2Client instance.
 * Accepts an optional config override for isolated unit tests.
 */
export const createGoogleOAuthClient = (configOverride = null) => {
    const config = configOverride || getGoogleOAuthConfig();

    if (!config.enabled) {
        throw new ValidationError(
            "Google authentication is currently disabled.",
            503,
            "GOOGLE_AUTH_DISABLED"
        );
    }

    return new OAuth2Client({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: config.redirectUri
    });
};

/**
 * Returns a memoized OAuth2Client instance when Google auth is enabled.
 * Refreshes automatically if non-secret configuration changes (e.g. redirectUri).
 */
export const getGoogleOAuthClient = () => {
    const config = getGoogleOAuthConfig();

    if (!config.enabled) {
        throw new ValidationError(
            "Google authentication is currently disabled.",
            503,
            "GOOGLE_AUTH_DISABLED"
        );
    }

    const nextKey = crypto
        .createHash("sha256")
        .update(`${config.clientId}\0${config.clientSecret}\0${config.redirectUri}`)
        .digest("hex");
    if (!cachedOAuthClient || cachedConfigKey !== nextKey) {
        cachedOAuthClient = createGoogleOAuthClient(config);
        cachedConfigKey = nextKey;
    }

    return cachedOAuthClient;
};

/**
 * Clears the cached OAuth2Client instance (useful for tests or graceful reload).
 */
export const resetGoogleOAuthClient = () => {
    cachedOAuthClient = null;
    cachedConfigKey = null;
};

/**
 * Startup-safe validation hook.
 * Silent and non-blocking when GOOGLE_AUTH_ENABLED is false;
 * throws credential-free ValidationError when enabled with invalid config.
 */
export const validateGoogleOAuthStartupConfig = () => {
    const config = getGoogleOAuthConfig();
    return {
        enabled: config.enabled,
        valid: true
    };
};

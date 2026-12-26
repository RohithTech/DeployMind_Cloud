import crypto from "node:crypto";
import { CodeChallengeMethod } from "google-auth-library";

import {
    GOOGLE_OAUTH_SCOPES,
    getGoogleOAuthClient,
    getGoogleOAuthConfig
} from "../config/googleOAuth.js";
import { ValidationError } from "../utils/fileValidator.js";

const ALLOWED_GOOGLE_ISSUERS = new Set([
    "accounts.google.com",
    "https://accounts.google.com"
]);

const sha256Digest = (value) =>
    crypto.createHash("sha256").update(value).digest();

const timingSafeStringEqual = (a, b) => {
    if (typeof a !== "string" || typeof b !== "string") {
        return false;
    }
    return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
};

/**
 * Generates an RFC 7636 PKCE S256 code challenge from a code verifier.
 */
export const createCodeChallengeS256 = (codeVerifier) => {
    if (typeof codeVerifier !== "string" || codeVerifier.length < 43) {
        throw new ValidationError(
            "Invalid PKCE code verifier.",
            500,
            "INVALID_PKCE_VERIFIER"
        );
    }
    return crypto.createHash("sha256").update(codeVerifier).digest("base64url");
};

/**
 * Builds the Google OAuth 2.0 / OIDC authorization URL using least-privilege scopes,
 * online access only (no Google refresh token), PKCE S256, state, and nonce.
 */
export const buildGoogleAuthorizationUrl = ({
    state,
    nonce,
    codeVerifier,
    oauthClient = null
} = {}) => {
    const config = getGoogleOAuthConfig();
    if (!config.enabled) {
        throw new ValidationError(
            "Google authentication is currently disabled.",
            503,
            "GOOGLE_AUTH_DISABLED"
        );
    }

    const client = oauthClient || getGoogleOAuthClient();
    const codeChallenge = createCodeChallengeS256(codeVerifier);

    return client.generateAuthUrl({
        access_type: "online",
        scope: GOOGLE_OAUTH_SCOPES,
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
        include_granted_scopes: false,
        prompt: "select_account",
        redirect_uri: config.redirectUri
    });
};

/**
 * Exchanges the authorization code for an ID token strictly on the backend.
 * Never persists or returns Google access tokens or refresh tokens.
 */
export const exchangeAuthorizationCode = async ({
    code,
    codeVerifier,
    oauthClient = null
} = {}) => {
    if (typeof code !== "string" || !code.trim() || code.length > 2048) {
        throw new ValidationError(
            "Invalid Google authorization code.",
            400,
            "INVALID_GOOGLE_CODE"
        );
    }

    if (typeof codeVerifier !== "string" || !codeVerifier.trim()) {
        throw new ValidationError(
            "Invalid PKCE code verifier.",
            400,
            "INVALID_PKCE_VERIFIER"
        );
    }

    const config = getGoogleOAuthConfig();
    if (!config.enabled) {
        throw new ValidationError(
            "Google authentication is currently disabled.",
            503,
            "GOOGLE_AUTH_DISABLED"
        );
    }

    const client = oauthClient || getGoogleOAuthClient();

    let tokens;
    try {
        const result = await client.getToken({
            code: code.trim(),
            codeVerifier: codeVerifier.trim(),
            redirect_uri: config.redirectUri
        });
        tokens = result?.tokens;
    } catch {
        throw new ValidationError(
            "Unable to verify Google authorization code.",
            401,
            "GOOGLE_TOKEN_EXCHANGE_FAILED"
        );
    }

    const idToken = typeof tokens?.id_token === "string" ? tokens.id_token.trim() : "";
    if (!idToken) {
        throw new ValidationError(
            "Google did not return a valid identity token.",
            401,
            "GOOGLE_ID_TOKEN_MISSING"
        );
    }

    return { idToken };
};

/**
 * Cryptographically verifies a Google ID token and extracts the minimal identity.
 * Validates signature, audience, issuer, expiration, nonce, verified email, and sub.
 * Tokens are never persisted or returned by this helper.
 */
export const verifyGoogleIdToken = async ({
    idToken,
    expectedNonce,
    oauthClient = null
} = {}) => {
    if (typeof idToken !== "string" || !idToken.trim()) {
        throw new ValidationError(
            "Missing Google identity token.",
            401,
            "GOOGLE_ID_TOKEN_MISSING"
        );
    }

    if (typeof expectedNonce !== "string" || !expectedNonce.trim()) {
        throw new ValidationError(
            "Invalid OIDC nonce.",
            400,
            "INVALID_OAUTH_NONCE"
        );
    }

    const config = getGoogleOAuthConfig();
    if (!config.enabled) {
        throw new ValidationError(
            "Google authentication is currently disabled.",
            503,
            "GOOGLE_AUTH_DISABLED"
        );
    }

    const client = oauthClient || getGoogleOAuthClient();

    let payload;
    try {
        const ticket = await client.verifyIdToken({
            idToken: idToken.trim(),
            audience: config.clientId
        });
        payload = ticket.getPayload();
    } catch {
        throw new ValidationError(
            "Google identity token verification failed.",
            401,
            "INVALID_GOOGLE_ID_TOKEN"
        );
    }

    if (!payload || typeof payload !== "object") {
        throw new ValidationError(
            "Google identity token payload is invalid.",
            401,
            "INVALID_GOOGLE_ID_TOKEN"
        );
    }

    if (!ALLOWED_GOOGLE_ISSUERS.has(payload.iss)) {
        throw new ValidationError(
            "Google identity token issuer is invalid.",
            401,
            "INVALID_GOOGLE_ISSUER"
        );
    }

    if (payload.aud !== config.clientId) {
        throw new ValidationError(
            "Google identity token audience is invalid.",
            401,
            "INVALID_GOOGLE_AUDIENCE"
        );
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
        throw new ValidationError(
            "Google identity token has expired.",
            401,
            "GOOGLE_ID_TOKEN_EXPIRED"
        );
    }

    if (!timingSafeStringEqual(payload.nonce, expectedNonce.trim())) {
        throw new ValidationError(
            "Google identity token nonce verification failed.",
            401,
            "INVALID_GOOGLE_NONCE"
        );
    }

    const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";

    if (!sub || !email) {
        throw new ValidationError(
            "Google identity token is missing required account claims.",
            401,
            "GOOGLE_IDENTITY_INCOMPLETE"
        );
    }

    if (payload.email_verified !== true) {
        throw new ValidationError(
            "Google account email address is not verified.",
            403,
            "GOOGLE_EMAIL_NOT_VERIFIED"
        );
    }

    return {
        sub,
        email,
        emailVerified: true,
        name: typeof payload.name === "string" ? payload.name.trim() : "",
        picture: typeof payload.picture === "string" ? payload.picture.trim() : null
    };
};

import { isGoogleAuthEnabled, getGoogleOAuthConfig } from "../config/googleOAuth.js";
import * as defaultAuthService from "../services/auth.service.js";
import * as defaultGoogleAuthService from "../services/googleAuth.service.js";
import {
    GOOGLE_OAUTH_BINDING_COOKIE_NAME,
    SECURITY_GRANT_COOKIE_NAME,
    clearGoogleOAuthBindingCookie,
    clearSecurityGrantCookie,
    consumeOAuthTransaction,
    consumeSecurityGrant,
    createOAuthTransaction,
    createSecurityGrant,
    ensureOAuthRedisAvailable,
    setGoogleOAuthBindingCookie,
    setSecurityGrantCookie
} from "../services/oauthTransaction.service.js";
import {
    REFRESH_COOKIE_NAME,
    clearRefreshTokenCookie,
    setRefreshTokenCookie
} from "../services/token.service.js";
import { ValidationError } from "../utils/fileValidator.js";

const DEFAULT_CLIENT_ORIGIN = "http://127.0.0.1:5173";

const SAFE_OAUTH_REDIRECT_ERROR_CODES = new Set([
    "GOOGLE_AUTH_DISABLED",
    "GOOGLE_OAUTH_CANCELLED",
    "GOOGLE_OAUTH_ERROR",
    "INVALID_OAUTH_STATE",
    "OAUTH_BINDING_MISMATCH",
    "OAUTH_STATE_EXPIRED",
    "OAUTH_TEMPORARILY_UNAVAILABLE",
    "OAUTH_TRANSACTION_ERROR",
    "GOOGLE_TOKEN_EXCHANGE_FAILED",
    "GOOGLE_ID_TOKEN_MISSING",
    "INVALID_GOOGLE_ID_TOKEN",
    "INVALID_GOOGLE_ISSUER",
    "INVALID_GOOGLE_AUDIENCE",
    "GOOGLE_ID_TOKEN_EXPIRED",
    "INVALID_GOOGLE_NONCE",
    "GOOGLE_IDENTITY_INCOMPLETE",
    "GOOGLE_EMAIL_NOT_VERIFIED",
    "GOOGLE_ACCOUNT_LINK_REQUIRED",
    "GOOGLE_ACCOUNT_ALREADY_LINKED",
    "GOOGLE_ALREADY_CONNECTED",
    "GOOGLE_IDENTITY_MISMATCH",
    "GOOGLE_NOT_CONNECTED",
    "PASSWORD_ALREADY_CONFIGURED",
    "ACCOUNT_INACTIVE",
    "GOOGLE_AUTH_FAILED"
]);

const getTrustedClientOrigin = () => {
    const raw = typeof process.env.CLIENT_URL === "string" ? process.env.CLIENT_URL.trim() : "";
    if (!raw) {
        return DEFAULT_CLIENT_ORIGIN;
    }
    try {
        const parsed = new URL(raw);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
            return parsed.origin;
        }
    } catch {
        // Fall through to default origin
    }
    return DEFAULT_CLIENT_ORIGIN;
};

const buildOAuthLoginErrorRedirect = (rawCode) => {
    const safeCode = SAFE_OAUTH_REDIRECT_ERROR_CODES.has(rawCode)
        ? rawCode
        : "GOOGLE_AUTH_FAILED";
    const url = new URL("/login", getTrustedClientOrigin());
    url.searchParams.set("oauthError", safeCode);
    return url.toString();
};

const buildOAuthSettingsRedirect = (params = {}) => {
    const url = new URL("/settings", getTrustedClientOrigin());
    url.searchParams.set("tab", "security");
    for (const [key, value] of Object.entries(params)) {
        if (typeof value === "string" && value.trim()) {
            url.searchParams.set(key, value.trim());
        }
    }
    return url.toString();
};

const buildOAuthSettingsErrorRedirect = (rawCode) => {
    const safeCode = SAFE_OAUTH_REDIRECT_ERROR_CODES.has(rawCode)
        ? rawCode
        : "GOOGLE_AUTH_FAILED";
    return buildOAuthSettingsRedirect({ googleError: safeCode });
};

const buildOAuthSuccessRedirect = (returnPath) => {
    const url = new URL("/auth/google/callback", getTrustedClientOrigin());
    if (typeof returnPath === "string" && returnPath.startsWith("/") && !returnPath.startsWith("//")) {
        url.searchParams.set("returnTo", returnPath);
    }
    return url.toString();
};

const handleControllerError = (res, error, fallbackCode = "AUTH_ERROR", fallbackMessage = "Authentication request failed.") => {
    if (error instanceof ValidationError || (error && typeof error.status === "number" && error.code)) {
        const payload = {
            success: false,
            code: error.code || fallbackCode,
            message: error.message || fallbackMessage
        };
        if (error.details !== undefined) {
            payload.details = error.details;
        }
        return res.status(error.status || 400).json(payload);
    }

    if (error && error.name === "ValidationError" && error.errors) {
        const messages = Object.values(error.errors)
            .map((e) => e && e.message)
            .filter(Boolean);
        return res.status(400).json({
            success: false,
            code: "VALIDATION_ERROR",
            message: messages[0] || "Invalid user input."
        });
    }

    if (error && error.code === 11000) {
        return res.status(409).json({
            success: false,
            code: "DUPLICATE_RESOURCE",
            message: "Resource already exists."
        });
    }

    return res.status(500).json({
        success: false,
        code: fallbackCode,
        message: fallbackMessage
    });
};

export const createAuthController = (authService = defaultAuthService, deps = {}) => {
    const googleAuthService = deps.googleAuthService || defaultGoogleAuthService;
    const oauthTxService = deps.oauthTransactionService || {
        ensureOAuthRedisAvailable,
        createOAuthTransaction,
        consumeOAuthTransaction,
        createSecurityGrant,
        consumeSecurityGrant
    };
    const isGoogleEnabledFn = deps.isGoogleAuthEnabled || isGoogleAuthEnabled;
    const getGoogleConfigFn = deps.getGoogleOAuthConfig || getGoogleOAuthConfig;
    const registerUser = async (req, res) => {
        try {
            const { user } = await authService.registerUserAccount(req.body);
            return res.status(201).json({
                success: true,
                message: "User registered successfully",
                user
            });
        } catch (error) {
            return handleControllerError(res, error, "REGISTRATION_FAILED", "User registration failed.");
        }
    };

    const loginUser = async (req, res) => {
        try {
            const result = await authService.loginUserAccount(req.body, {
                userAgent: req.get("user-agent") || null,
                ipAddress: req.ip || null
            });

            setRefreshTokenCookie(res, result.rawRefreshToken, result.expiresAt);

            return res.status(200).json({
                success: true,
                message: "Login successful",
                accessToken: result.accessToken,
                user: result.user
            });
        } catch (error) {
            return handleControllerError(res, error, "LOGIN_FAILED", "Login failed.");
        }
    };

    const refreshAccessToken = async (req, res) => {
        try {
            const rawRefreshToken = req.cookies ? req.cookies[REFRESH_COOKIE_NAME] : null;
            const result = await authService.refreshUserSession({
                rawRefreshToken,
                userAgent: req.get("user-agent") || null,
                ipAddress: req.ip || null
            });

            setRefreshTokenCookie(res, result.rawRefreshToken, result.expiresAt);

            return res.status(200).json({
                success: true,
                message: "Access token refreshed",
                accessToken: result.accessToken
            });
        } catch (error) {
            clearRefreshTokenCookie(res);
            return handleControllerError(res, error, "TOKEN_REFRESH_FAILED", "Unable to refresh access token.");
        }
    };

    const logoutUser = async (req, res) => {
        try {
            const rawRefreshToken = req.cookies ? req.cookies[REFRESH_COOKIE_NAME] : null;
            await authService.logoutCurrentSession({ rawRefreshToken });
            clearRefreshTokenCookie(res);

            return res.status(200).json({
                success: true,
                message: "Logged out successfully"
            });
        } catch (error) {
            clearRefreshTokenCookie(res);
            return handleControllerError(res, error, "LOGOUT_FAILED", "Logout failed.");
        }
    };

    const logoutAllDevices = async (req, res) => {
        try {
            await authService.logoutAllSessions({ userId: req.user.id });
            clearRefreshTokenCookie(res);

            return res.status(200).json({
                success: true,
                message: "Logged out from all devices successfully"
            });
        } catch (error) {
            return handleControllerError(res, error, "LOGOUT_ALL_FAILED", "Failed to log out from all devices.");
        }
    };

    const getCurrentUser = async (req, res) => {
        try {
            const { user } = await authService.getCurrentUserProfile({ userId: req.user.id });
            return res.status(200).json({
                success: true,
                user
            });
        } catch (error) {
            return handleControllerError(res, error, "PROFILE_FETCH_FAILED", "Failed to retrieve user profile.");
        }
    };

    const updateUserProfile = async (req, res) => {
        try {
            const { user } = await authService.updateCurrentUserProfile({
                userId: req.user.id,
                rawBody: req.body
            });

            return res.status(200).json({
                success: true,
                message: "Profile updated successfully",
                user
            });
        } catch (error) {
            return handleControllerError(res, error, "PROFILE_UPDATE_FAILED", "Failed to update user profile.");
        }
    };

    const changeUserPassword = async (req, res) => {
        try {
            await authService.changeUserPassword({
                userId: req.user.id,
                rawBody: req.body
            });

            clearRefreshTokenCookie(res);

            return res.status(200).json({
                success: true,
                message: "Password changed successfully. Please log in again."
            });
        } catch (error) {
            return handleControllerError(res, error, "PASSWORD_CHANGE_FAILED", "Failed to change password.");
        }
    };

    const forgotPassword = async (req, res) => {
        try {
            const result = await authService.requestPasswordResetOtp(req.body);
            return res.status(200).json({
                success: true,
                message: result.message,
                expiresIn: result.expiresIn
            });
        } catch (error) {
            return handleControllerError(
                res,
                error,
                "FORGOT_PASSWORD_FAILED",
                "Unable to process password reset request."
            );
        }
    };

    const verifyOtp = async (req, res) => {
        try {
            const result = await authService.verifyPasswordResetOtp(req.body);
            return res.status(200).json({
                success: true,
                message: "OTP verified successfully.",
                resetToken: result.resetToken,
                expiresIn: result.expiresIn
            });
        } catch (error) {
            return handleControllerError(
                res,
                error,
                "OTP_VERIFICATION_FAILED",
                "Unable to verify code."
            );
        }
    };

    const resendOtp = async (req, res) => {
        try {
            const result = await authService.resendPasswordResetOtp(req.body);
            return res.status(200).json({
                success: true,
                message: result.message,
                expiresIn: result.expiresIn
            });
        } catch (error) {
            return handleControllerError(
                res,
                error,
                "RESEND_OTP_FAILED",
                "Unable to resend verification code."
            );
        }
    };

    const resetPassword = async (req, res) => {
        try {
            await authService.resetPasswordWithToken(req.body);
            clearRefreshTokenCookie(res);

            return res.status(200).json({
                success: true,
                message: "Password reset successful. Please log in with your new password."
            });
        } catch (error) {
            return handleControllerError(
                res,
                error,
                "PASSWORD_RESET_FAILED",
                "Unable to reset password."
            );
        }
    };

    const startGoogleOAuth = async (req, res) => {
        const prefersJson =
            typeof req.get("accept") === "string" &&
            !req.get("accept").includes("text/html") &&
            req.get("accept").includes("application/json");

        try {
            if (!isGoogleEnabledFn()) {
                if (prefersJson) {
                    return res.status(503).json({
                        success: false,
                        code: "GOOGLE_AUTH_DISABLED",
                        message: "Google sign-in is currently disabled."
                    });
                }
                return res.redirect(302, buildOAuthLoginErrorRedirect("GOOGLE_AUTH_DISABLED"));
            }

            getGoogleConfigFn();
            await oauthTxService.ensureOAuthRedisAvailable();

            const returnPath = typeof req.query?.returnTo === "string"
                ? req.query.returnTo
                : undefined;

            const tx = await oauthTxService.createOAuthTransaction({ returnPath });
            setGoogleOAuthBindingCookie(res, tx.bindingToken);

            const authorizationUrl = googleAuthService.buildGoogleAuthorizationUrl({
                state: tx.state,
                nonce: tx.nonce,
                codeVerifier: tx.codeVerifier
            });

            return res.redirect(302, authorizationUrl);
        } catch (error) {
            clearGoogleOAuthBindingCookie(res);
            if (prefersJson) {
                return handleControllerError(
                    res,
                    error,
                    "GOOGLE_OAUTH_START_FAILED",
                    "Unable to initiate Google sign-in."
                );
            }
            const errorCode = error && typeof error.code === "string"
                ? error.code
                : "GOOGLE_AUTH_FAILED";
            return res.redirect(302, buildOAuthLoginErrorRedirect(errorCode));
        }
    };

    const handleGoogleOAuthCallback = async (req, res) => {
        let txPurpose = "login";
        try {
            if (!isGoogleEnabledFn()) {
                clearGoogleOAuthBindingCookie(res);
                return res.redirect(302, buildOAuthLoginErrorRedirect("GOOGLE_AUTH_DISABLED"));
            }

            getGoogleConfigFn();

            if (typeof req.query?.error === "string" && req.query.error.trim()) {
                clearGoogleOAuthBindingCookie(res);
                const isCancelled = req.query.error.trim() === "access_denied";
                return res.redirect(
                    302,
                    buildOAuthLoginErrorRedirect(
                        isCancelled ? "GOOGLE_OAUTH_CANCELLED" : "GOOGLE_OAUTH_ERROR"
                    )
                );
            }

            const state = typeof req.query?.state === "string" ? req.query.state : "";
            const code = typeof req.query?.code === "string" ? req.query.code : "";
            const bindingToken = req.cookies
                ? req.cookies[GOOGLE_OAUTH_BINDING_COOKIE_NAME]
                : "";

            const tx = await oauthTxService.consumeOAuthTransaction({
                state,
                bindingToken
            });
            txPurpose = tx.purpose || "login";

            clearGoogleOAuthBindingCookie(res);

            const { idToken } = await googleAuthService.exchangeAuthorizationCode({
                code,
                codeVerifier: tx.codeVerifier
            });

            const identity = await googleAuthService.verifyGoogleIdToken({
                idToken,
                expectedNonce: tx.nonce
            });

            if (txPurpose === "create_password") {
                await authService.verifyGoogleReauthForPasswordCreation({
                    userId: tx.userId,
                    googleSub: identity.sub
                });

                const { grantToken } = await oauthTxService.createSecurityGrant({
                    purpose: "create_password",
                    userId: tx.userId,
                    sessionId: tx.sessionId
                });

                setSecurityGrantCookie(res, grantToken);
                return res.redirect(302, buildOAuthSettingsRedirect({ reauth: "create_password" }));
            }

            if (txPurpose === "connect_google") {
                await authService.linkGoogleAccountToUser({
                    userId: tx.userId,
                    identity
                });

                return res.redirect(302, buildOAuthSettingsRedirect({ googleStatus: "connected" }));
            }

            const sessionResult = await authService.authenticateWithGoogleIdentity(identity, {
                userAgent: req.get("user-agent") || null,
                ipAddress: req.ip || null
            });

            // Reuse existing HttpOnly refresh cookie — NEVER put tokens in redirect URLs.
            setRefreshTokenCookie(res, sessionResult.rawRefreshToken, sessionResult.expiresAt);

            return res.redirect(302, buildOAuthSuccessRedirect(tx.returnPath));
        } catch (error) {
            clearGoogleOAuthBindingCookie(res);
            const errorCode = error && typeof error.code === "string"
                ? error.code
                : "GOOGLE_AUTH_FAILED";
            if (txPurpose === "create_password" || txPurpose === "connect_google") {
                clearSecurityGrantCookie(res);
                return res.redirect(302, buildOAuthSettingsErrorRedirect(errorCode));
            }
            return res.redirect(302, buildOAuthLoginErrorRedirect(errorCode));
        }
    };

    const startGooglePasswordCreateReauth = async (req, res) => {
        try {
            if (!isGoogleEnabledFn()) {
                return res.status(503).json({
                    success: false,
                    code: "GOOGLE_AUTH_DISABLED",
                    message: "Google verification is currently disabled."
                });
            }

            getGoogleConfigFn();
            await authService.assertCanStartPasswordCreationReauth({ userId: req.user.id });
            await oauthTxService.ensureOAuthRedisAvailable();

            const tx = await oauthTxService.createOAuthTransaction({
                purpose: "create_password",
                userId: req.user.id,
                sessionId: req.user.sessionId,
                returnPath: "/settings?tab=security"
            });

            setGoogleOAuthBindingCookie(res, tx.bindingToken);

            const authorizationUrl = googleAuthService.buildGoogleAuthorizationUrl({
                state: tx.state,
                nonce: tx.nonce,
                codeVerifier: tx.codeVerifier
            });

            return res.status(200).json({
                success: true,
                authorizationUrl
            });
        } catch (error) {
            clearGoogleOAuthBindingCookie(res);
            return handleControllerError(
                res,
                error,
                "GOOGLE_REAUTH_START_FAILED",
                "Unable to start Google verification."
            );
        }
    };

    const createFirstPassword = async (req, res) => {
        try {
            const grantToken = req.cookies
                ? req.cookies[SECURITY_GRANT_COOKIE_NAME]
                : "";

            await oauthTxService.consumeSecurityGrant({
                grantToken,
                expectedPurpose: "create_password",
                expectedUserId: req.user.id,
                expectedSessionId: req.user.sessionId
            });

            clearSecurityGrantCookie(res);

            await authService.createFirstPassword({
                userId: req.user.id,
                rawBody: req.body
            });

            clearRefreshTokenCookie(res);

            return res.status(200).json({
                success: true,
                message: "Password created successfully. Please sign in again."
            });
        } catch (error) {
            clearSecurityGrantCookie(res);
            return handleControllerError(
                res,
                error,
                "PASSWORD_CREATION_FAILED",
                "Unable to create password."
            );
        }
    };

    const startGoogleConnect = async (req, res) => {
        try {
            if (!isGoogleEnabledFn()) {
                return res.status(503).json({
                    success: false,
                    code: "GOOGLE_AUTH_DISABLED",
                    message: "Google sign-in is currently disabled."
                });
            }

            getGoogleConfigFn();
            await authService.verifyCurrentPasswordForGoogleAction({
                userId: req.user.id,
                rawBody: req.body,
                action: "connect"
            });
            await oauthTxService.ensureOAuthRedisAvailable();

            const tx = await oauthTxService.createOAuthTransaction({
                purpose: "connect_google",
                userId: req.user.id,
                sessionId: req.user.sessionId,
                returnPath: "/settings?tab=security"
            });

            setGoogleOAuthBindingCookie(res, tx.bindingToken);

            const authorizationUrl = googleAuthService.buildGoogleAuthorizationUrl({
                state: tx.state,
                nonce: tx.nonce,
                codeVerifier: tx.codeVerifier
            });

            return res.status(200).json({
                success: true,
                authorizationUrl
            });
        } catch (error) {
            clearGoogleOAuthBindingCookie(res);
            return handleControllerError(
                res,
                error,
                "GOOGLE_CONNECT_START_FAILED",
                "Unable to start Google account connection."
            );
        }
    };

    const disconnectGoogle = async (req, res) => {
        try {
            const { user } = await authService.disconnectGoogleAccount({
                userId: req.user.id,
                rawBody: req.body
            });

            return res.status(200).json({
                success: true,
                message: "Google account disconnected successfully.",
                user
            });
        } catch (error) {
            return handleControllerError(
                res,
                error,
                "GOOGLE_DISCONNECT_FAILED",
                "Unable to disconnect Google account."
            );
        }
    };

    return {
        registerUser,
        loginUser,
        refreshAccessToken,
        logoutUser,
        logoutAllDevices,
        getCurrentUser,
        updateUserProfile,
        changeUserPassword,
        forgotPassword,
        verifyOtp,
        resendOtp,
        resetPassword,
        startGoogleOAuth,
        handleGoogleOAuthCallback,
        startGooglePasswordCreateReauth,
        createFirstPassword,
        startGoogleConnect,
        disconnectGoogle
    };
};

const defaultController = createAuthController();

export const registerUser = defaultController.registerUser;
export const loginUser = defaultController.loginUser;
export const refreshAccessToken = defaultController.refreshAccessToken;
export const logoutUser = defaultController.logoutUser;
export const logoutAllDevices = defaultController.logoutAllDevices;
export const getCurrentUser = defaultController.getCurrentUser;
export const updateUserProfile = defaultController.updateUserProfile;
export const changeUserPassword = defaultController.changeUserPassword;
export const forgotPassword = defaultController.forgotPassword;
export const verifyOtp = defaultController.verifyOtp;
export const resendOtp = defaultController.resendOtp;
export const resetPassword = defaultController.resetPassword;
export const startGoogleOAuth = defaultController.startGoogleOAuth;
export const handleGoogleOAuthCallback = defaultController.handleGoogleOAuthCallback;
export const startGooglePasswordCreateReauth = defaultController.startGooglePasswordCreateReauth;
export const createFirstPassword = defaultController.createFirstPassword;
export const startGoogleConnect = defaultController.startGoogleConnect;
export const disconnectGoogle = defaultController.disconnectGoogle;

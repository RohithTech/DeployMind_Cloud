import mongoose from "mongoose";

import { User } from "../models/user.model.js";
import { RefreshToken } from "../models/refreshToken.model.js";
import { isTrustedOrigin, verifyAccessToken } from "../services/token.service.js";

const sendAuthError = (res, status, code, message) =>
    res.status(status).json({
        success: false,
        code,
        message
    });

export const createAuthenticateUser = (deps = {}) => {
    const UserModel = deps.UserModel || User;
    const RefreshTokenModel = deps.RefreshTokenModel || RefreshToken;
    const verifyTokenFn = deps.verifyAccessToken || verifyAccessToken;
    const isValidId = deps.isValidObjectId || mongoose.isValidObjectId;

    return async (req, res, next) => {
        try {
            const authHeader = req.get("authorization");
            if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
                return sendAuthError(
                    res,
                    401,
                    "AUTHENTICATION_REQUIRED",
                    "Authentication required. Provide a valid Bearer access token."
                );
            }

            const token = authHeader.slice(7).trim();
            if (!token) {
                return sendAuthError(
                    res,
                    401,
                    "AUTHENTICATION_REQUIRED",
                    "Authentication required. Provide a valid Bearer access token."
                );
            }

            const decoded = verifyTokenFn(token);

            if (!isValidId(decoded.sub)) {
                return sendAuthError(res, 401, "INVALID_ACCESS_TOKEN", "Invalid access token subject.");
            }

            const user = await UserModel.findById(decoded.sub).lean();
            if (!user) {
                return sendAuthError(res, 401, "USER_NOT_FOUND", "Authenticated user no longer exists.");
            }

            if (user.status !== "active") {
                return sendAuthError(
                    res,
                    403,
                    "ACCOUNT_INACTIVE",
                    "Account is suspended or inactive. Access denied."
                );
            }

            if (user.tokenVersion !== decoded.tv) {
                return sendAuthError(
                    res,
                    401,
                    "TOKEN_REVOKED",
                    "Session has been invalidated. Please log in again."
                );
            }

            if (user.passwordChangedAt && typeof decoded.iat === "number") {
                const changedAtMs = new Date(user.passwordChangedAt).getTime();
                if (decoded.iat * 1000 < changedAtMs - 1000) {
                    return sendAuthError(
                        res,
                        401,
                        "TOKEN_REVOKED",
                        "Password was recently changed. Please log in again."
                    );
                }
            }

            const activeSession = await RefreshTokenModel.exists({
                userId: user._id,
                sessionId: decoded.sid,
                revokedAt: null,
                expiresAt: { $gt: new Date() }
            });

            if (!activeSession) {
                return sendAuthError(
                    res,
                    401,
                    "SESSION_REVOKED",
                    "Session has been logged out or expired. Please log in again."
                );
            }

            req.user = {
                id: String(user._id),
                name: user.name,
                email: user.email,
                role: user.role,
                status: user.status,
                sessionId: decoded.sid,
                tokenVersion: user.tokenVersion
            };

            return next();
        } catch (error) {
            if (error && (error.status === 401 || error.status === 403 || error.status === 500)) {
                return sendAuthError(
                    res,
                    error.status,
                    error.code || "AUTHENTICATION_FAILED",
                    error.message || "Authentication failed."
                );
            }

            return sendAuthError(
                res,
                401,
                "AUTHENTICATION_FAILED",
                "Authentication failed."
            );
        }
    };
};

export const authenticateUser = createAuthenticateUser();

export const verifyTrustedOrigin = (req, res, next) => {
    const fetchSite = req.get("sec-fetch-site");
    if (typeof fetchSite === "string" && fetchSite.toLowerCase() === "cross-site") {
        return sendAuthError(
            res,
            403,
            "CSRF_BLOCKED",
            "Cross-site cookie requests are not permitted."
        );
    }

    const origin = req.get("origin");
    if (origin !== undefined) {
        if (!isTrustedOrigin(origin)) {
            return sendAuthError(
                res,
                403,
                "CSRF_ORIGIN_MISMATCH",
                "Request origin is not trusted for cookie-authenticated operations."
            );
        }
        return next();
    }

    const referer = req.get("referer");
    if (referer !== undefined) {
        if (!isTrustedOrigin(referer)) {
            return sendAuthError(
                res,
                403,
                "CSRF_ORIGIN_MISMATCH",
                "Request referer is not trusted for cookie-authenticated operations."
            );
        }
        return next();
    }

    return next();
};

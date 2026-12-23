import * as defaultAuthService from "../services/auth.service.js";
import {
    REFRESH_COOKIE_NAME,
    clearRefreshTokenCookie,
    setRefreshTokenCookie
} from "../services/token.service.js";
import { ValidationError } from "../utils/fileValidator.js";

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

export const createAuthController = (authService = defaultAuthService) => {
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
        resetPassword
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

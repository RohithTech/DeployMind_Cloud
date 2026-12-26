import express from "express";

import { createAuthController } from "../controllers/auth.controller.js";
import { authenticateUser as defaultAuthenticateUser, verifyTrustedOrigin } from "../middleware/auth.middleware.js";
import { createAuthRateLimiters } from "../middleware/authRateLimit.middleware.js";

export const createAuthRouter = (options = {}) => {
    const router = express.Router();
    const controller = options.controller || createAuthController(options.authService);
    const authenticateUser = options.authenticateUser || defaultAuthenticateUser;
    const limiters = options.limiters || createAuthRateLimiters(options.rateLimitOverrides);

    router.post("/register", limiters.registerRateLimiter, controller.registerUser);
    router.post("/login", limiters.loginRateLimiter, controller.loginUser);
    router.post("/refresh", limiters.refreshRateLimiter, verifyTrustedOrigin, controller.refreshAccessToken);
    router.post("/logout", verifyTrustedOrigin, controller.logoutUser);
    router.post("/logout-all", authenticateUser, controller.logoutAllDevices);

    router.get("/me", authenticateUser, controller.getCurrentUser);
    router.patch("/profile", authenticateUser, controller.updateUserProfile);
    router.patch(
        "/change-password",
        limiters.passwordChangeRateLimiter,
        authenticateUser,
        controller.changeUserPassword
    );

    router.post("/forgot-password", limiters.forgotPasswordRateLimiter, controller.forgotPassword);
    router.post("/verify-otp", limiters.verifyOtpRateLimiter, controller.verifyOtp);
    router.post("/resend-otp", limiters.resendOtpRateLimiter, controller.resendOtp);
    router.post("/reset-password", limiters.resetPasswordRateLimiter, controller.resetPassword);

    // Google OAuth 2.0 / OIDC endpoints
    router.get("/google/start", limiters.googleOAuthStartRateLimiter, controller.startGoogleOAuth);
    router.get("/google/callback", limiters.googleOAuthCallbackRateLimiter, controller.handleGoogleOAuthCallback);

    // Authenticated provider & security management endpoints
    router.post(
        "/google/reauth/start",
        limiters.googleOAuthStartRateLimiter,
        authenticateUser,
        controller.startGooglePasswordCreateReauth
    );
    router.post(
        "/create-password",
        limiters.passwordChangeRateLimiter,
        authenticateUser,
        controller.createFirstPassword
    );
    router.post(
        "/google/connect/start",
        limiters.passwordChangeRateLimiter,
        authenticateUser,
        controller.startGoogleConnect
    );
    router.post(
        "/google/disconnect",
        limiters.passwordChangeRateLimiter,
        authenticateUser,
        controller.disconnectGoogle
    );

    return router;
};

export default createAuthRouter();

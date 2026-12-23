import bcrypt from "bcrypt";
import mongoose from "mongoose";

import { User } from "../models/user.model.js";
import { RefreshToken } from "../models/refreshToken.model.js";
import { PasswordResetOtp } from "../models/passwordResetOtp.model.js";
import { PasswordResetToken } from "../models/passwordResetToken.model.js";
import { ValidationError } from "../utils/fileValidator.js";
import {
    BCRYPT_MAX_PASSWORD_BYTES,
    validateChangePasswordInput,
    validateForgotPasswordInput,
    validateLoginInput,
    validateProfileUpdateInput,
    validateRegistrationInput,
    validateResendOtpInput,
    validateResetPasswordInput,
    validateVerifyOtpInput
} from "../utils/authValidation.utils.js";
import {
    generateChallengeId,
    generateOpaqueRefreshToken,
    generateOpaqueResetToken,
    generateSessionId,
    generateSixDigitOtp,
    generateTokenFamilyId,
    getAuthConfig,
    getPasswordResetConfig,
    hashOtp,
    hashRefreshToken,
    hashResetToken,
    signAccessToken,
    timingSafeHashEqual
} from "./token.service.js";
import * as defaultEmailService from "./email.service.js";

// Precomputed dummy bcrypt hash (12 rounds) for constant-time missing-user login checks
const DUMMY_PASSWORD_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEe.1xR8mY7m7y4S3p5b4Q2X4G7X2x7Q8mG";
const DUMMY_OTP_HASH = "0".repeat(64);
const FORGOT_PASSWORD_GENERIC_MESSAGE =
    "If the email is registered, a verification code will be sent.";

const formatPublicUser = (user) => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status
});

const formatFullProfile = (user) => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null
});

const isTransactionUnsupportedError = (error) => {
    if (!error) return false;
    const msg = String(error.message || "");
    return (
        error.code === 20 ||
        /Transaction numbers are only allowed on a replica set/i.test(msg) ||
        /transactions are not supported/i.test(msg)
    );
};

export const createAuthService = (deps = {}) => {
    const UserModel = deps.UserModel || User;
    const RefreshTokenModel = deps.RefreshTokenModel || RefreshToken;
    const PasswordResetOtpModel = deps.PasswordResetOtpModel || PasswordResetOtp;
    const PasswordResetTokenModel = deps.PasswordResetTokenModel || PasswordResetToken;
    const bcryptLib = deps.bcryptLib || bcrypt;
    const emailService = deps.emailService || defaultEmailService;
    const nowFn = deps.nowFn || (() => new Date());
    const otpGenerator = deps.otpGenerator || generateSixDigitOtp;
    const resetTokenGenerator = deps.resetTokenGenerator || generateOpaqueResetToken;
    const mongooseInstance = deps.mongooseInstance || mongoose;
    const otpCooldownStore = deps.otpCooldownStore || new Map();

    const runWithOptionalTransaction = async (work) => {
        const canTryTransaction =
            !deps.disableTransactions &&
            mongooseInstance &&
            mongooseInstance.connection &&
            mongooseInstance.connection.readyState === 1 &&
            typeof mongooseInstance.startSession === "function";

        if (!canTryTransaction) {
            return work(null);
        }

        let session;
        try {
            session = await mongooseInstance.startSession();
            let result;
            await session.withTransaction(async () => {
                result = await work(session);
            });
            return result;
        } catch (error) {
            if (isTransactionUnsupportedError(error)) {
                return work(null);
            }
            throw error;
        } finally {
            if (session && typeof session.endSession === "function") {
                await session.endSession();
            }
        }
    };

    const pruneExpiredCooldowns = (nowMs, cooldownMs) => {
        if (otpCooldownStore.size < 500) {
            return;
        }
        for (const [key, sentAtMs] of otpCooldownStore.entries()) {
            if (nowMs - sentAtMs >= cooldownMs) {
                otpCooldownStore.delete(key);
            }
        }
    };

    const registerUserAccount = async (rawBody) => {
        const { name, email, password } = validateRegistrationInput(rawBody);
        const { bcryptSaltRounds } = getAuthConfig();

        const existingUser = await UserModel.findOne({ email }).lean();
        if (existingUser) {
            throw new ValidationError(
                "An account with this email already exists.",
                409,
                "EMAIL_ALREADY_EXISTS"
            );
        }

        const passwordHash = await bcryptLib.hash(password, bcryptSaltRounds);

        let createdUser;
        try {
            createdUser = await UserModel.create({
                name,
                email,
                passwordHash,
                role: "client",
                status: "active",
                tokenVersion: 0
            });
        } catch (error) {
            if (error && error.code === 11000) {
                throw new ValidationError(
                    "An account with this email already exists.",
                    409,
                    "EMAIL_ALREADY_EXISTS"
                );
            }
            throw error;
        }

        return {
            user: formatPublicUser(createdUser)
        };
    };

    const loginUserAccount = async (rawBody, { userAgent = null, ipAddress = null } = {}) => {
        const { email, password } = validateLoginInput(rawBody);
        const config = getAuthConfig();

        const user = await UserModel.findOne({ email }).select("+passwordHash");

        // Enforce bcrypt 72-byte ceiling cleanly without truncation or revealing password rules on login
        if (!user || Buffer.byteLength(password, "utf8") > BCRYPT_MAX_PASSWORD_BYTES) {
            await bcryptLib.compare("dummy_constant_time_check", DUMMY_PASSWORD_HASH);
            throw new ValidationError(
                "Invalid email or password.",
                401,
                "INVALID_CREDENTIALS"
            );
        }

        const passwordMatches = await bcryptLib.compare(password, user.passwordHash);
        if (!passwordMatches) {
            throw new ValidationError(
                "Invalid email or password.",
                401,
                "INVALID_CREDENTIALS"
            );
        }

        if (user.status !== "active") {
            throw new ValidationError(
                "Account is suspended or inactive. Please contact an administrator.",
                403,
                "ACCOUNT_INACTIVE"
            );
        }

        const now = nowFn();
        user.lastLoginAt = now;
        await user.save();

        const sessionId = generateSessionId();
        const tokenFamilyId = generateTokenFamilyId();
        const rawRefreshToken = generateOpaqueRefreshToken();
        const tokenHash = hashRefreshToken(rawRefreshToken);
        const expiresAt = new Date(now.getTime() + config.refreshExpiresMs);

        await RefreshTokenModel.create({
            userId: user._id,
            tokenHash,
            sessionId,
            tokenFamilyId,
            userAgent: typeof userAgent === "string" ? userAgent.slice(0, 512) : null,
            ipAddress: typeof ipAddress === "string" ? ipAddress.slice(0, 128) : null,
            expiresAt
        });

        const accessToken = signAccessToken({
            userId: user._id,
            sessionId,
            tokenVersion: user.tokenVersion,
            role: user.role
        });

        return {
            accessToken,
            rawRefreshToken,
            expiresAt,
            user: {
                id: String(user._id),
                name: user.name,
                email: user.email,
                role: user.role
            }
        };
    };

    const refreshUserSession = async ({ rawRefreshToken, userAgent = null, ipAddress = null } = {}) => {
        if (typeof rawRefreshToken !== "string" || !rawRefreshToken.trim()) {
            throw new ValidationError(
                "Refresh token cookie is missing.",
                401,
                "MISSING_REFRESH_TOKEN"
            );
        }

        const config = getAuthConfig();
        const tokenHash = hashRefreshToken(rawRefreshToken.trim());
        const now = nowFn();

        // Atomic single-use token consumption prevents race-condition reuse
        const consumedToken = await RefreshTokenModel.findOneAndUpdate(
            {
                tokenHash,
                revokedAt: null,
                expiresAt: { $gt: now }
            },
            {
                $set: { revokedAt: now }
            },
            { new: false }
        );

        if (!consumedToken) {
            const existingToken = await RefreshTokenModel.findOne({ tokenHash }).lean();

            if (!existingToken) {
                throw new ValidationError(
                    "Invalid refresh token.",
                    401,
                    "INVALID_REFRESH_TOKEN"
                );
            }

            if (existingToken.revokedAt) {
                // Replay or concurrent reuse detected: revoke the entire token family
                await RefreshTokenModel.updateMany(
                    { tokenFamilyId: existingToken.tokenFamilyId, revokedAt: null },
                    { $set: { revokedAt: now } }
                );
                throw new ValidationError(
                    "Refresh token reuse detected. Session has been revoked for security.",
                    401,
                    "REFRESH_TOKEN_REUSED"
                );
            }

            await RefreshTokenModel.updateOne(
                { _id: existingToken._id, revokedAt: null },
                { $set: { revokedAt: now } }
            );
            throw new ValidationError(
                "Refresh token has expired. Please log in again.",
                401,
                "REFRESH_TOKEN_EXPIRED"
            );
        }

        const user = await UserModel.findById(consumedToken.userId).lean();
        if (!user || user.status !== "active") {
            await RefreshTokenModel.updateMany(
                { tokenFamilyId: consumedToken.tokenFamilyId, revokedAt: null },
                { $set: { revokedAt: now } }
            );
            throw new ValidationError(
                "Account is suspended or inactive.",
                403,
                "ACCOUNT_INACTIVE"
            );
        }

        const newRawRefreshToken = generateOpaqueRefreshToken();
        const newTokenHash = hashRefreshToken(newRawRefreshToken);
        const newExpiresAt = new Date(now.getTime() + config.refreshExpiresMs);

        const replacementDoc = await RefreshTokenModel.create({
            userId: user._id,
            tokenHash: newTokenHash,
            sessionId: consumedToken.sessionId,
            tokenFamilyId: consumedToken.tokenFamilyId,
            userAgent: typeof userAgent === "string" ? userAgent.slice(0, 512) : consumedToken.userAgent,
            ipAddress: typeof ipAddress === "string" ? ipAddress.slice(0, 128) : consumedToken.ipAddress,
            expiresAt: newExpiresAt
        });

        await RefreshTokenModel.updateOne(
            { _id: consumedToken._id },
            { $set: { replacedByTokenId: replacementDoc._id } }
        );

        const accessToken = signAccessToken({
            userId: user._id,
            sessionId: consumedToken.sessionId,
            tokenVersion: user.tokenVersion,
            role: user.role
        });

        return {
            accessToken,
            rawRefreshToken: newRawRefreshToken,
            expiresAt: newExpiresAt
        };
    };

    const logoutCurrentSession = async ({ rawRefreshToken } = {}) => {
        if (typeof rawRefreshToken !== "string" || !rawRefreshToken.trim()) {
            return { loggedOut: true, alreadyLoggedOut: true };
        }

        const tokenHash = hashRefreshToken(rawRefreshToken.trim());
        const tokenRecord = await RefreshTokenModel.findOne({ tokenHash }).lean();

        if (!tokenRecord) {
            return { loggedOut: true, alreadyLoggedOut: true };
        }

        const now = nowFn();
        await RefreshTokenModel.updateMany(
            {
                userId: tokenRecord.userId,
                sessionId: tokenRecord.sessionId,
                revokedAt: null
            },
            { $set: { revokedAt: now } }
        );

        return { loggedOut: true, alreadyLoggedOut: Boolean(tokenRecord.revokedAt) };
    };

    const logoutAllSessions = async ({ userId }) => {
        const now = nowFn();
        await UserModel.findByIdAndUpdate(userId, { $inc: { tokenVersion: 1 } });
        await RefreshTokenModel.updateMany(
            { userId, revokedAt: null },
            { $set: { revokedAt: now } }
        );
        return { loggedOutAll: true };
    };

    const getCurrentUserProfile = async ({ userId }) => {
        const user = await UserModel.findById(userId).lean();
        if (!user || user.status !== "active") {
            throw new ValidationError("Authenticated user not found.", 401, "USER_NOT_FOUND");
        }
        return { user: formatFullProfile(user) };
    };

    const updateCurrentUserProfile = async ({ userId, rawBody }) => {
        const { name } = validateProfileUpdateInput(rawBody);

        const updated = await UserModel.findOneAndUpdate(
            { _id: userId, status: "active" },
            { $set: { name } },
            { new: true, runValidators: true }
        ).lean();

        if (!updated) {
            throw new ValidationError("Authenticated user not found.", 401, "USER_NOT_FOUND");
        }

        return { user: formatFullProfile(updated) };
    };

    const changeUserPassword = async ({ userId, rawBody }) => {
        const { currentPassword, newPassword } = validateChangePasswordInput(rawBody);
        const { bcryptSaltRounds } = getAuthConfig();

        const user = await UserModel.findById(userId).select("+passwordHash");
        if (!user || user.status !== "active") {
            throw new ValidationError("Authenticated user not found.", 401, "USER_NOT_FOUND");
        }

        if (Buffer.byteLength(currentPassword, "utf8") > BCRYPT_MAX_PASSWORD_BYTES) {
            throw new ValidationError(
                "Current password is incorrect.",
                401,
                "INVALID_CURRENT_PASSWORD"
            );
        }

        const currentMatches = await bcryptLib.compare(currentPassword, user.passwordHash);
        if (!currentMatches) {
            throw new ValidationError(
                "Current password is incorrect.",
                401,
                "INVALID_CURRENT_PASSWORD"
            );
        }

        const reusedCurrent = await bcryptLib.compare(newPassword, user.passwordHash);
        if (reusedCurrent) {
            throw new ValidationError(
                "New password must be different from your current password.",
                400,
                "PASSWORD_REUSE_NOT_ALLOWED"
            );
        }

        const now = nowFn();
        user.passwordHash = await bcryptLib.hash(newPassword, bcryptSaltRounds);
        user.passwordChangedAt = now;
        user.tokenVersion += 1;
        await user.save();

        await RefreshTokenModel.updateMany(
            { userId: user._id, revokedAt: null },
            { $set: { revokedAt: now } }
        );

        return { passwordChanged: true };
    };

    const requestPasswordResetOtp = async (rawBody) => {
        const { email } = validateForgotPasswordInput(rawBody);
        const config = getPasswordResetConfig();
        const now = nowFn();
        const nowMs = now.getTime();

        pruneExpiredCooldowns(nowMs, config.otpResendCooldownMs);

        // Enforce cooldown uniformly across registered and unregistered emails
        // to prevent email enumeration while surviving OTP deletion/expiry.
        const lastSentAtMs = otpCooldownStore.get(email);
        if (typeof lastSentAtMs === "number" && nowMs - lastSentAtMs < config.otpResendCooldownMs) {
            const retryAfterSeconds = Math.max(
                1,
                Math.ceil((config.otpResendCooldownMs - (nowMs - lastSentAtMs)) / 1000)
            );
            throw new ValidationError(
                `Please wait ${retryAfterSeconds} second(s) before requesting another verification code.`,
                429,
                "OTP_RESEND_COOLDOWN",
                { retryAfterSeconds }
            );
        }

        otpCooldownStore.set(email, nowMs);

        const user = await UserModel.findOne({ email }).lean();

        if (!user || user.status !== "active") {
            // Perform equivalent hashing work so timing does not reveal account existence
            hashOtp({
                userId: "dummy-user",
                challengeId: "dummy-challenge",
                otp: "000000",
                secret: config.otpHashSecret
            });

            return {
                message: FORGOT_PASSWORD_GENERIC_MESSAGE,
                expiresIn: config.otpExpirySeconds
            };
        }

        const challengeId = generateChallengeId();
        const otp = otpGenerator();
        const otpHash = hashOtp({
            userId: user._id,
            challengeId,
            otp,
            secret: config.otpHashSecret
        });
        const expiresAt = new Date(nowMs + config.otpExpiryMs);

        // Invalidate any previous password reset authorization tokens when issuing a new challenge
        await PasswordResetTokenModel.deleteMany({ userId: user._id });

        // Atomically create or replace the single active OTP challenge for this user
        await PasswordResetOtpModel.findOneAndUpdate(
            { userId: user._id },
            {
                $set: {
                    challengeId,
                    otpHash,
                    attempts: 0,
                    expiresAt
                }
            },
            { upsert: true, new: true }
        );

        try {
            await emailService.sendPasswordResetOtpEmail({
                to: user.email,
                otp,
                recipientName: user.name,
                expirySeconds: config.otpExpirySeconds
            });
        } catch {
            // Safely remove only the failed challenge; never delete a newer replacement challenge
            await PasswordResetOtpModel.deleteOne({ userId: user._id, challengeId });
            if (otpCooldownStore.get(email) === nowMs) {
                otpCooldownStore.delete(email);
            }
            // Return the same safe response to prevent email enumeration or SMTP detail leakage
        }

        return {
            message: FORGOT_PASSWORD_GENERIC_MESSAGE,
            expiresIn: config.otpExpirySeconds
        };
    };

    const resendPasswordResetOtp = async (rawBody) => {
        validateResendOtpInput(rawBody);
        return requestPasswordResetOtp(rawBody);
    };

    const verifyPasswordResetOtp = async (rawBody) => {
        const { email, otp } = validateVerifyOtpInput(rawBody);
        const config = getPasswordResetConfig();
        const now = nowFn();

        const user = await UserModel.findOne({ email }).lean();
        if (!user || user.status !== "active") {
            const dummyCandidate = hashOtp({
                userId: "dummy-user",
                challengeId: "dummy-challenge",
                otp,
                secret: config.otpHashSecret
            });
            timingSafeHashEqual(dummyCandidate, DUMMY_OTP_HASH);
            throw new ValidationError(
                "Invalid or expired verification code.",
                400,
                "INVALID_OR_EXPIRED_OTP"
            );
        }

        const challenge = await PasswordResetOtpModel.findOne({ userId: user._id })
            .select("+otpHash")
            .lean();

        if (!challenge) {
            throw new ValidationError(
                "Invalid or expired verification code.",
                400,
                "INVALID_OR_EXPIRED_OTP"
            );
        }

        // Explicit expiry check — never depend solely on MongoDB asynchronous TTL cleanup
        if (
            !(challenge.expiresAt instanceof Date) ||
            challenge.expiresAt.getTime() <= now.getTime()
        ) {
            await PasswordResetOtpModel.deleteOne({
                userId: user._id,
                challengeId: challenge.challengeId
            });
            throw new ValidationError(
                "Verification code has expired. Please request a new one.",
                400,
                "OTP_EXPIRED"
            );
        }

        if (challenge.attempts >= config.otpMaxAttempts) {
            await PasswordResetOtpModel.deleteOne({
                userId: user._id,
                challengeId: challenge.challengeId
            });
            throw new ValidationError(
                "Maximum verification attempts exceeded. Please request a new code.",
                429,
                "OTP_MAX_ATTEMPTS_EXCEEDED"
            );
        }

        const candidateHash = hashOtp({
            userId: user._id,
            challengeId: challenge.challengeId,
            otp,
            secret: config.otpHashSecret
        });

        const isMatch = timingSafeHashEqual(candidateHash, challenge.otpHash);

        if (!isMatch) {
            const incremented = await PasswordResetOtpModel.findOneAndUpdate(
                {
                    userId: user._id,
                    challengeId: challenge.challengeId,
                    expiresAt: { $gt: now },
                    attempts: { $lt: config.otpMaxAttempts }
                },
                { $inc: { attempts: 1 } },
                { new: true }
            );

            if (!incremented) {
                throw new ValidationError(
                    "Invalid or expired verification code.",
                    400,
                    "INVALID_OR_EXPIRED_OTP"
                );
            }

            if (incremented.attempts >= config.otpMaxAttempts) {
                await PasswordResetOtpModel.deleteOne({
                    userId: user._id,
                    challengeId: challenge.challengeId
                });
                throw new ValidationError(
                    "Maximum verification attempts exceeded. Please request a new code.",
                    429,
                    "OTP_MAX_ATTEMPTS_EXCEEDED"
                );
            }

            throw new ValidationError(
                "Invalid or expired verification code.",
                400,
                "INVALID_OR_EXPIRED_OTP"
            );
        }

        const rawResetToken = resetTokenGenerator();
        const tokenHash = hashResetToken(rawResetToken);
        const resetExpiresAt = new Date(now.getTime() + config.resetTokenExpiryMs);

        await runWithOptionalTransaction(async (session) => {
            const opts = session ? { session } : {};

            // Atomic single-use consumption prevents concurrent verification of the same OTP
            const consumedOtp = await PasswordResetOtpModel.findOneAndDelete(
                {
                    userId: user._id,
                    challengeId: challenge.challengeId,
                    expiresAt: { $gt: now },
                    attempts: { $lt: config.otpMaxAttempts }
                },
                opts
            );

            if (!consumedOtp) {
                throw new ValidationError(
                    "Invalid or expired verification code.",
                    400,
                    "INVALID_OR_EXPIRED_OTP"
                );
            }

            await PasswordResetTokenModel.deleteMany({ userId: user._id }, opts);

            const tokenPayload = {
                userId: user._id,
                tokenHash,
                expiresAt: resetExpiresAt
            };
            if (session) {
                await PasswordResetTokenModel.create([tokenPayload], { session });
            } else {
                await PasswordResetTokenModel.create(tokenPayload);
            }
        });

        return {
            resetToken: rawResetToken,
            expiresIn: config.resetTokenExpirySeconds
        };
    };

    const resetPasswordWithToken = async (rawBody) => {
        const { resetToken, newPassword } = validateResetPasswordInput(rawBody);
        const { bcryptSaltRounds } = getAuthConfig();
        const now = nowFn();
        const tokenHash = hashResetToken(resetToken);

        const existingToken = await PasswordResetTokenModel.findOne({
            tokenHash,
            expiresAt: { $gt: now }
        }).lean();

        if (!existingToken) {
            throw new ValidationError(
                "Invalid or expired password reset token.",
                400,
                "INVALID_OR_EXPIRED_RESET_TOKEN"
            );
        }

        const candidateUser = await UserModel.findById(existingToken.userId).select("+passwordHash");
        if (!candidateUser || candidateUser.status !== "active") {
            await PasswordResetTokenModel.deleteOne({ _id: existingToken._id });
            throw new ValidationError(
                "Invalid or expired password reset token.",
                400,
                "INVALID_OR_EXPIRED_RESET_TOKEN"
            );
        }

        const reusedCurrent = await bcryptLib.compare(newPassword, candidateUser.passwordHash);
        if (reusedCurrent) {
            throw new ValidationError(
                "New password must be different from your current password.",
                400,
                "PASSWORD_REUSE_NOT_ALLOWED"
            );
        }

        const newPasswordHash = await bcryptLib.hash(newPassword, bcryptSaltRounds);

        await runWithOptionalTransaction(async (session) => {
            const opts = session ? { session } : {};

            // Atomic single-use consumption prevents concurrent reset-token replay
            const consumedToken = await PasswordResetTokenModel.findOneAndDelete(
                {
                    tokenHash,
                    expiresAt: { $gt: now }
                },
                opts
            );

            if (!consumedToken) {
                throw new ValidationError(
                    "Invalid or expired password reset token.",
                    400,
                    "INVALID_OR_EXPIRED_RESET_TOKEN"
                );
            }

            const updatedUser = await UserModel.findOneAndUpdate(
                { _id: consumedToken.userId, status: "active" },
                {
                    $set: {
                        passwordHash: newPasswordHash,
                        passwordChangedAt: now
                    },
                    $inc: { tokenVersion: 1 }
                },
                { returnDocument: 'after', ...opts }
            );

            if (!updatedUser) {
                throw new ValidationError(
                    "Invalid or expired password reset token.",
                    400,
                    "INVALID_OR_EXPIRED_RESET_TOKEN"
                );
            }

            await RefreshTokenModel.updateMany(
                { userId: consumedToken.userId, revokedAt: null },
                { $set: { revokedAt: now } },
                opts
            );

            await PasswordResetOtpModel.deleteMany({ userId: consumedToken.userId }, opts);
            await PasswordResetTokenModel.deleteMany({ userId: consumedToken.userId }, opts);
        });

        return { passwordReset: true };
    };

    return {
        registerUserAccount,
        loginUserAccount,
        refreshUserSession,
        logoutCurrentSession,
        logoutAllSessions,
        getCurrentUserProfile,
        updateCurrentUserProfile,
        changeUserPassword,
        requestPasswordResetOtp,
        resendPasswordResetOtp,
        verifyPasswordResetOtp,
        resetPasswordWithToken
    };
};

const defaultAuthService = createAuthService();

export const registerUserAccount = (rawBody) => defaultAuthService.registerUserAccount(rawBody);
export const loginUserAccount = (rawBody, ctx) => defaultAuthService.loginUserAccount(rawBody, ctx);
export const refreshUserSession = (ctx) => defaultAuthService.refreshUserSession(ctx);
export const logoutCurrentSession = (ctx) => defaultAuthService.logoutCurrentSession(ctx);
export const logoutAllSessions = (ctx) => defaultAuthService.logoutAllSessions(ctx);
export const getCurrentUserProfile = (ctx) => defaultAuthService.getCurrentUserProfile(ctx);
export const updateCurrentUserProfile = (ctx) => defaultAuthService.updateCurrentUserProfile(ctx);
export const changeUserPassword = (ctx) => defaultAuthService.changeUserPassword(ctx);
export const requestPasswordResetOtp = (rawBody) =>
    defaultAuthService.requestPasswordResetOtp(rawBody);
export const resendPasswordResetOtp = (rawBody) =>
    defaultAuthService.resendPasswordResetOtp(rawBody);
export const verifyPasswordResetOtp = (rawBody) =>
    defaultAuthService.verifyPasswordResetOtp(rawBody);
export const resetPasswordWithToken = (rawBody) =>
    defaultAuthService.resetPasswordWithToken(rawBody);

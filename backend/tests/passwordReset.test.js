import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import bcrypt from "bcrypt";

import { PasswordResetOtp } from "../models/passwordResetOtp.model.js";
import { PasswordResetToken } from "../models/passwordResetToken.model.js";
import { User } from "../models/user.model.js";
import { createAuthService } from "../services/auth.service.js";
import { createAuthController } from "../controllers/auth.controller.js";
import { createAuthRouter } from "../routes/auth.routes.js";
import { createAuthenticateUser } from "../middleware/auth.middleware.js";
import { createAuthRateLimiters } from "../middleware/authRateLimit.middleware.js";
import {
    buildPasswordResetOtpEmail,
    createEmailService,
    escapeHtml
} from "../services/email.service.js";
import {
    generateOpaqueResetToken,
    generateSixDigitOtp,
    hashOtp,
    hashResetToken,
    timingSafeHashEqual
} from "../services/token.service.js";

const TEST_JWT_SECRET = "test-jwt-secret-key-at-least-32-characters-long-12345";
const TEST_OTP_SECRET = "test-otp-hmac-secret-key-at-least-32-characters-98765";

const matchesFilter = (doc, filter) => {
    for (const [key, val] of Object.entries(filter || {})) {
        if (
            val &&
            typeof val === "object" &&
            !(val instanceof mongoose.Types.ObjectId) &&
            !(val instanceof Date)
        ) {
            if ("$gt" in val) {
                if (!(doc[key] instanceof Date) || !(doc[key].getTime() > val.$gt.getTime())) {
                    return false;
                }
                continue;
            }
            if ("$lt" in val) {
                if (typeof doc[key] !== "number" || !(doc[key] < val.$lt)) {
                    return false;
                }
                continue;
            }
            if ("$type" in val) {
                if (val.$type === "string" && typeof doc[key] !== "string") {
                    return false;
                }
                if (val.$type !== "string" && typeof doc[key] !== val.$type) {
                    return false;
                }
                continue;
            }
        }
        if (val === null) {
            if (doc[key] !== null && doc[key] !== undefined) return false;
            continue;
        }
        if (String(doc[key]) !== String(val)) return false;
    }
    return true;
};

/**
 * Isolated in-memory Mongoose-compatible repository double for password-reset tests.
 * Guarantees automated tests never touch the live `deploymind` Atlas database.
 */
const createIsolatedPasswordResetStore = () => {
    const users = [];
    const refreshTokens = [];
    const otps = [];
    const resetTokens = [];
    let forceOtpError = null;
    let forceResetDbError = null;

    const wrapUserDoc = (raw) => {
        const doc = {
            ...raw,
            async save() {
                doc.updatedAt = new Date();
                const idx = users.findIndex((u) => String(u._id) === String(doc._id));
                if (idx !== -1) users[idx] = { ...doc };
                return doc;
            }
        };
        return doc;
    };

    const wrapQuery = (getResult, secretField = "passwordHash", isUser = true) => {
        let includeSecret = false;
        const api = {
            select(spec) {
                if (typeof spec === "string" && spec.includes(`+${secretField}`)) {
                    includeSecret = true;
                }
                return api;
            },
            lean() {
                return Promise.resolve(getResult()).then((doc) => {
                    if (!doc) return null;
                    const copy = { ...doc };
                    if (!includeSecret) delete copy[secretField];
                    return copy;
                });
            },
            then(resolve, reject) {
                return Promise.resolve(getResult())
                    .then((doc) => {
                        if (!doc) return null;
                        const result = isUser ? wrapUserDoc(doc) : { ...doc };
                        if (!includeSecret) delete result[secretField];
                        return result;
                    })
                    .then(resolve, reject);
            }
        };
        return api;
    };

    const UserModel = {
        async create(payload) {
            if (users.some((u) => u.email === payload.email)) {
                const err = new Error("Duplicate key");
                err.code = 11000;
                throw err;
            }
            const now = new Date();
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                name: payload.name,
                email: payload.email,
                passwordHash: payload.passwordHash,
                role: payload.role || "client",
                status: payload.status || "active",
                lastLoginAt: null,
                passwordChangedAt: null,
                tokenVersion: payload.tokenVersion ?? 0,
                createdAt: now,
                updatedAt: now
            };
            users.push(doc);
            return wrapUserDoc(doc);
        },
        findOne(filter) {
            return wrapQuery(() => users.find((u) => matchesFilter(u, filter)) || null);
        },
        findById(id) {
            return wrapQuery(() => users.find((u) => String(u._id) === String(id)) || null);
        },
        findByIdAndUpdate(id, update) {
            const idx = users.findIndex((u) => String(u._id) === String(id));
            if (idx === -1) return wrapQuery(() => null);
            if (update.$inc) {
                for (const [k, v] of Object.entries(update.$inc)) {
                    users[idx][k] = (users[idx][k] || 0) + v;
                }
            }
            if (update.$set) Object.assign(users[idx], update.$set);
            users[idx].updatedAt = new Date();
            return wrapQuery(() => users[idx]);
        },
        findOneAndUpdate(filter, update) {
            if (forceResetDbError) {
                const err = forceResetDbError;
                return wrapQuery(() => Promise.reject(err));
            }
            const idx = users.findIndex((u) => matchesFilter(u, filter));
            if (idx === -1) return wrapQuery(() => null);
            if (update.$set) Object.assign(users[idx], update.$set);
            if (update.$inc) {
                for (const [k, v] of Object.entries(update.$inc)) {
                    users[idx][k] = (users[idx][k] || 0) + v;
                }
            }
            users[idx].updatedAt = new Date();
            return wrapQuery(() => users[idx]);
        }
    };

    const RefreshTokenModel = {
        async create(payload) {
            const now = new Date();
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...payload,
                revokedAt: payload.revokedAt ?? null,
                replacedByTokenId: payload.replacedByTokenId ?? null,
                createdAt: now,
                updatedAt: now
            };
            refreshTokens.push(doc);
            return { ...doc };
        },
        findOne(filter) {
            return wrapQuery(
                () => refreshTokens.find((t) => matchesFilter(t, filter)) || null,
                "tokenHash",
                false
            );
        },
        async exists(filter) {
            return refreshTokens.some((t) => matchesFilter(t, filter)) ? { _id: true } : null;
        },
        findOneAndUpdate(filter, update, options = {}) {
            const idx = refreshTokens.findIndex((t) => matchesFilter(t, filter));
            if (idx === -1) return wrapQuery(() => null, "tokenHash", false);
            const before = { ...refreshTokens[idx] };
            if (update.$set) Object.assign(refreshTokens[idx], update.$set);
            refreshTokens[idx].updatedAt = new Date();
            return wrapQuery(
                () => (options.new === false ? before : refreshTokens[idx]),
                "tokenHash",
                false
            );
        },
        async updateOne(filter, update) {
            const idx = refreshTokens.findIndex((t) => matchesFilter(t, filter));
            if (idx !== -1 && update.$set) {
                Object.assign(refreshTokens[idx], update.$set);
                refreshTokens[idx].updatedAt = new Date();
            }
            return { modifiedCount: idx === -1 ? 0 : 1 };
        },
        async updateMany(filter, update) {
            let count = 0;
            for (const token of refreshTokens) {
                if (matchesFilter(token, filter)) {
                    if (update.$set) Object.assign(token, update.$set);
                    token.updatedAt = new Date();
                    count += 1;
                }
            }
            return { modifiedCount: count };
        }
    };

    const PasswordResetOtpModel = {
        findOne(filter) {
            if (forceOtpError) {
                const err = forceOtpError;
                return wrapQuery(() => Promise.reject(err), "otpHash", false);
            }
            return wrapQuery(
                () => otps.find((o) => matchesFilter(o, filter)) || null,
                "otpHash",
                false
            );
        },
        findOneAndUpdate(filter, update, options = {}) {
            if (forceOtpError) {
                const err = forceOtpError;
                return wrapQuery(() => Promise.reject(err), "otpHash", false);
            }
            let idx = otps.findIndex((o) => matchesFilter(o, filter));
            if (idx === -1) {
                if (!options.upsert) {
                    return wrapQuery(() => null, "otpHash", false);
                }
                const now = new Date();
                const created = {
                    _id: new mongoose.Types.ObjectId(),
                    userId: filter.userId,
                    challengeId: update.$set?.challengeId,
                    otpHash: update.$set?.otpHash,
                    attempts: update.$set?.attempts ?? 0,
                    expiresAt: update.$set?.expiresAt,
                    createdAt: now,
                    updatedAt: now
                };
                otps.push(created);
                return wrapQuery(() => created, "otpHash", false);
            }
            if (update.$set) Object.assign(otps[idx], update.$set);
            if (update.$inc) {
                for (const [k, v] of Object.entries(update.$inc)) {
                    otps[idx][k] = (otps[idx][k] || 0) + v;
                }
            }
            otps[idx].updatedAt = new Date();
            return wrapQuery(() => otps[idx], "otpHash", false);
        },
        async findOneAndDelete(filter) {
            const idx = otps.findIndex((o) => matchesFilter(o, filter));
            if (idx === -1) return null;
            const [deleted] = otps.splice(idx, 1);
            return { ...deleted };
        },
        async deleteOne(filter) {
            const idx = otps.findIndex((o) => matchesFilter(o, filter));
            if (idx === -1) return { deletedCount: 0 };
            otps.splice(idx, 1);
            return { deletedCount: 1 };
        },
        async deleteMany(filter) {
            let deletedCount = 0;
            for (let i = otps.length - 1; i >= 0; i -= 1) {
                if (matchesFilter(otps[i], filter)) {
                    otps.splice(i, 1);
                    deletedCount += 1;
                }
            }
            return { deletedCount };
        }
    };

    const PasswordResetTokenModel = {
        async create(payload) {
            const item = Array.isArray(payload) ? payload[0] : payload;
            const now = new Date();
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                userId: item.userId,
                tokenHash: item.tokenHash,
                expiresAt: item.expiresAt,
                createdAt: now,
                updatedAt: now
            };
            resetTokens.push(doc);
            return { ...doc };
        },
        findOne(filter) {
            return wrapQuery(
                () => resetTokens.find((t) => matchesFilter(t, filter)) || null,
                "tokenHash",
                false
            );
        },
        async findOneAndDelete(filter) {
            const idx = resetTokens.findIndex((t) => matchesFilter(t, filter));
            if (idx === -1) return null;
            const [deleted] = resetTokens.splice(idx, 1);
            return { ...deleted };
        },
        async deleteOne(filter) {
            const idx = resetTokens.findIndex((t) => matchesFilter(t, filter));
            if (idx === -1) return { deletedCount: 0 };
            resetTokens.splice(idx, 1);
            return { deletedCount: 1 };
        },
        async deleteMany(filter) {
            let deletedCount = 0;
            for (let i = resetTokens.length - 1; i >= 0; i -= 1) {
                if (matchesFilter(resetTokens[i], filter)) {
                    resetTokens.splice(i, 1);
                    deletedCount += 1;
                }
            }
            return { deletedCount };
        }
    };

    return {
        users,
        refreshTokens,
        otps,
        resetTokens,
        UserModel,
        RefreshTokenModel,
        PasswordResetOtpModel,
        PasswordResetTokenModel,
        setForceOtpError: (err) => {
            forceOtpError = err;
        },
        setForceResetDbError: (err) => {
            forceResetDbError = err;
        }
    };
};

const createMockEmailService = () => {
    const sentEmails = [];
    let shouldFail = null;
    let onSendHook = null;

    return {
        sentEmails,
        setShouldFail: (err) => {
            shouldFail = err;
        },
        setOnSendHook: (fn) => {
            onSendHook = fn;
        },
        async sendPasswordResetOtpEmail(payload) {
            if (onSendHook) {
                await onSendHook(payload);
            }
            if (shouldFail) {
                throw shouldFail;
            }
            sentEmails.push({ ...payload });
            return { sent: true, messageId: `<mock-${sentEmails.length}@deploymind.test>` };
        }
    };
};

const startTestServer = async (rateLimitOverrides = {}, serviceOverrides = {}) => {
    process.env.JWT_ACCESS_SECRET = TEST_JWT_SECRET;
    process.env.OTP_HASH_SECRET = TEST_OTP_SECRET;
    process.env.OTP_EXPIRY_SECONDS = "120";
    process.env.OTP_MAX_ATTEMPTS = "5";
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
    process.env.PASSWORD_RESET_TOKEN_EXPIRY_SECONDS = "300";
    process.env.BCRYPT_SALT_ROUNDS = "10";
    process.env.NODE_ENV = "test";

    let currentMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const clock = {
        now: () => new Date(currentMs),
        advanceMs: (ms) => {
            currentMs += ms;
        }
    };

    const store = createIsolatedPasswordResetStore();
    const emailService = createMockEmailService();
    const otpCooldownStore = new Map();

    const authService = createAuthService({
        UserModel: store.UserModel,
        RefreshTokenModel: store.RefreshTokenModel,
        PasswordResetOtpModel: store.PasswordResetOtpModel,
        PasswordResetTokenModel: store.PasswordResetTokenModel,
        bcryptLib: bcrypt,
        emailService,
        nowFn: clock.now,
        otpCooldownStore,
        disableTransactions: true,
        ...serviceOverrides
    });

    const authenticateUser = createAuthenticateUser({
        UserModel: store.UserModel,
        RefreshTokenModel: store.RefreshTokenModel
    });

    const limiters = createAuthRateLimiters({
        otpRequestEmailMax: 50,
        otpRequestIpMax: 100,
        verifyOtpEmailMax: 100,
        verifyOtpIpMax: 100,
        resetPasswordMax: 100,
        ...rateLimitOverrides
    });

    const testApp = express();
    testApp.use(express.json());
    testApp.use(cookieParser());
    testApp.use(
        "/api/auth",
        createAuthRouter({
            controller: createAuthController(authService),
            authenticateUser,
            limiters
        })
    );

    const server = http.createServer(testApp);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const request = async (method, path, { body, headers = {} } = {}) => {
        const res = await fetch(`${baseUrl}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                ...headers
            },
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, headers: res.headers, body: json };
    };

    return {
        store,
        emailService,
        clock,
        otpCooldownStore,
        request,
        close: () => new Promise((resolve) => server.close(resolve))
    };
};

test("OTP & Reset Token cryptographic helpers and email template security", async (t) => {
    await t.test("1. Secure six-digit OTP generation produces exact 6 numerical digits", () => {
        const seen = new Set();
        for (let i = 0; i < 200; i += 1) {
            const otp = generateSixDigitOtp();
            assert.match(otp, /^\d{6}$/);
            const num = Number(otp);
            assert.ok(num >= 100000 && num <= 999999);
            seen.add(otp);
        }
        assert.ok(seen.size > 150, "Generated OTPs should show high entropy");
    });

    await t.test("17. Reset token generation returns 64-char hex opaque token", () => {
        const tokenA = generateOpaqueResetToken();
        const tokenB = generateOpaqueResetToken();
        assert.match(tokenA, /^[a-f0-9]{64}$/);
        assert.notEqual(tokenA, tokenB);
        assert.notEqual(hashResetToken(tokenA), tokenA);
    });

    await t.test("3. HMAC OTP hash is bound to userId and challengeId and compared timing-safely", () => {
        const h1 = hashOtp({ userId: "u1", challengeId: "c1", otp: "123456", secret: TEST_OTP_SECRET });
        const h2 = hashOtp({ userId: "u2", challengeId: "c1", otp: "123456", secret: TEST_OTP_SECRET });
        const h3 = hashOtp({ userId: "u1", challengeId: "c2", otp: "123456", secret: TEST_OTP_SECRET });
        assert.notEqual(h1, h2);
        assert.notEqual(h1, h3);
        assert.notEqual(h1, "123456");
        assert.equal(timingSafeHashEqual(h1, h1), true);
        assert.equal(timingSafeHashEqual(h1, h2), false);
        assert.equal(timingSafeHashEqual(h1, "short"), false);
    });

    await t.test("2. Email template includes subject, plain text, HTML, escaped user input, and no secrets", () => {
        const escaped = escapeHtml('<script>alert("xss")</script> & \'test\'');
        assert.equal(
            escaped,
            "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;"
        );

        const email = buildPasswordResetOtpEmail({
            otp: "482910",
            recipientName: "<b>Rohith</b>",
            expirySeconds: 120
        });
        assert.equal(email.subject, "DeployMind — Password Reset Verification Code");
        assert.ok(email.text.includes("482910"));
        assert.ok(email.text.includes("120 seconds"));
        assert.ok(email.html.includes("482910"));
        assert.ok(email.html.includes("&lt;b&gt;Rohith&lt;/b&gt;"));
        assert.ok(!email.html.includes("<b>Rohith</b>"));
        assert.ok(!/passwordHash|resetToken|Bearer/i.test(email.text));
    });

    await t.test("Nodemailer email service delivers via mocked transporter and hides SMTP errors", async () => {
        let captured = null;
        const mockTransporter = {
            async sendMail(msg) {
                captured = msg;
                return { messageId: "<unit@test>" };
            }
        };
        const svc = createEmailService({
            transporter: mockTransporter,
            getSmtpConfig: () => ({
                host: "smtp.gmail.com",
                port: 465,
                secure: true,
                user: "sender@example.com",
                pass: "super-secret-app-password",
                fromName: "DeployMind",
                fromEmail: "sender@example.com",
                isConfigured: true
            })
        });

        const res = await svc.sendPasswordResetOtpEmail({
            to: "user@example.com",
            otp: "654321",
            recipientName: "Alice",
            expirySeconds: 120
        });
        assert.equal(res.sent, true);
        assert.equal(captured.to, "user@example.com");
        assert.ok(captured.text.includes("654321"));

        const failingSvc = createEmailService({
            transporter: {
                async sendMail() {
                    const err = new Error("Auth failed for super-secret-app-password");
                    err.code = "EAUTH";
                    throw err;
                }
            },
            getSmtpConfig: () => ({
                host: "smtp.gmail.com",
                port: 465,
                secure: true,
                user: "sender@example.com",
                pass: "super-secret-app-password",
                fromName: "DeployMind",
                fromEmail: "sender@example.com",
                isConfigured: true
            })
        });

        await assert.rejects(
            () => failingSvc.sendPasswordResetOtpEmail({ to: "a@b.com", otp: "111222" }),
            (error) => {
                assert.equal(error.code, "EMAIL_DELIVERY_FAILED");
                assert.ok(!error.message.includes("super-secret-app-password"));
                return true;
            }
        );
    });
});

test("27. Mongoose OTP and ResetToken schema indexes, TTL, and serialization", async () => {
    const otpIndexes = PasswordResetOtp.schema.indexes();
    assert.ok(
        otpIndexes.some(([fields, opts]) => fields.userId === 1 && opts.unique === true),
        "PasswordResetOtp must have unique userId index"
    );
    assert.ok(
        otpIndexes.some(([fields, opts]) => fields.expiresAt === 1 && opts.expireAfterSeconds === 0),
        "PasswordResetOtp must have TTL index on expiresAt with expireAfterSeconds: 0"
    );

    const tokenIndexes = PasswordResetToken.schema.indexes();
    assert.ok(
        tokenIndexes.some(([fields, opts]) => fields.tokenHash === 1 && opts.unique === true),
        "PasswordResetToken must have unique tokenHash index"
    );
    assert.ok(
        tokenIndexes.some(([fields, opts]) => fields.expiresAt === 1 && opts.expireAfterSeconds === 0),
        "PasswordResetToken must have TTL index on expiresAt with expireAfterSeconds: 0"
    );

    // Ensure User model does NOT have any TTL index
    const userIndexes = User.schema.indexes();
    assert.ok(
        !userIndexes.some(([, opts]) => opts && opts.expireAfterSeconds !== undefined),
        "User model must NEVER have a TTL index"
    );

    // Ensure otpHash & tokenHash are stripped from serialization
    const otpDoc = new PasswordResetOtp({
        userId: new mongoose.Types.ObjectId(),
        challengeId: "challenge-1",
        otpHash: "a".repeat(64),
        attempts: 0,
        expiresAt: new Date(Date.now() + 60000)
    });
    await otpDoc.validate();
    assert.equal(otpDoc.toJSON().otpHash, undefined);
    assert.equal(otpDoc.toObject().otpHash, undefined);

    const badOtpDoc = new PasswordResetOtp({
        userId: new mongoose.Types.ObjectId(),
        challengeId: "challenge-2",
        otpHash: "a".repeat(64),
        attempts: -1,
        expiresAt: new Date(Date.now() + 60000)
    });
    await assert.rejects(() => badOtpDoc.validate());

    const tokenDoc = new PasswordResetToken({
        userId: new mongoose.Types.ObjectId(),
        tokenHash: "b".repeat(64),
        expiresAt: new Date(Date.now() + 300000)
    });
    await tokenDoc.validate();
    assert.equal(tokenDoc.toJSON().tokenHash, undefined);
    assert.equal(tokenDoc.toObject().tokenHash, undefined);
});

test("Full forgot-password, verify-otp, resend-otp, and reset-password workflows", async (t) => {
    const ctx = await startTestServer();
    t.after(ctx.close);

    // Register & log in a user to obtain active access + refresh tokens
    const regRes = await ctx.request("POST", "/api/auth/register", {
        body: {
            name: "Rohith Test",
            email: "rohith@example.com",
            password: "OldStrongPassword@123",
            confirmPassword: "OldStrongPassword@123"
        }
    });
    assert.equal(regRes.status, 201);

    const loginRes = await ctx.request("POST", "/api/auth/login", {
        body: {
            email: "rohith@example.com",
            password: "OldStrongPassword@123"
        }
    });
    assert.equal(loginRes.status, 200);
    const oldAccessToken = loginRes.body.accessToken;
    const oldCookie = loginRes.headers.get("set-cookie").split(";")[0];

    // Also add a suspended user for enumeration test
    await ctx.store.UserModel.create({
        name: "Suspended User",
        email: "suspended@example.com",
        passwordHash: await bcrypt.hash("StrongPassword@123", 10),
        role: "client",
        status: "suspended"
    });

    await t.test("14. Email enumeration prevention returns identical response", async () => {
        const resRegistered = await ctx.request("POST", "/api/auth/forgot-password", {
            body: { email: "ROHITH@example.com" }
        });
        const resMissing = await ctx.request("POST", "/api/auth/forgot-password", {
            body: { email: "nobody@example.com" }
        });
        const resSuspended = await ctx.request("POST", "/api/auth/forgot-password", {
            body: { email: "suspended@example.com" }
        });

        assert.equal(resRegistered.status, 200);
        assert.equal(resMissing.status, 200);
        assert.equal(resSuspended.status, 200);
        assert.deepEqual(resRegistered.body, resMissing.body);
        assert.deepEqual(resRegistered.body, resSuspended.body);
        assert.equal(resRegistered.body.expiresIn, 120);
        assert.equal(ctx.emailService.sentEmails.length, 1);
        assert.equal(ctx.emailService.sentEmails[0].to, "rohith@example.com");
    });

    await t.test("3. Stored OTP is hashed and never returned in API response", () => {
        const sentOtp = ctx.emailService.sentEmails[0].otp;
        assert.match(sentOtp, /^\d{6}$/);
        assert.equal(ctx.store.otps.length, 1);
        assert.notEqual(ctx.store.otps[0].otpHash, sentOtp);
        assert.match(ctx.store.otps[0].otpHash, /^[a-f0-9]{64}$/);
        assert.equal(ctx.store.otps[0].attempts, 0);
    });

    await t.test("11. Resend cooldown enforces 60s for registered and unregistered emails", async () => {
        const resReg = await ctx.request("POST", "/api/auth/resend-otp", {
            body: { email: "rohith@example.com" }
        });
        const resUnreg = await ctx.request("POST", "/api/auth/resend-otp", {
            body: { email: "nobody@example.com" }
        });
        assert.equal(resReg.status, 429);
        assert.equal(resReg.body.code, "OTP_RESEND_COOLDOWN");
        assert.equal(resUnreg.status, 429);
        assert.equal(resUnreg.body.code, "OTP_RESEND_COOLDOWN");
    });

    await t.test("5 & 10. Incorrect OTP increments attempts and locks after 5 failures", async () => {
        const validOtp = ctx.emailService.sentEmails[0].otp;
        const wrongOtp = validOtp === "000000" ? "111111" : "000000";

        for (let i = 1; i <= 4; i += 1) {
            const res = await ctx.request("POST", "/api/auth/verify-otp", {
                body: { email: "rohith@example.com", otp: wrongOtp }
            });
            assert.equal(res.status, 400);
            assert.equal(ctx.store.otps[0].attempts, i);
        }

        const fifthRes = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp: wrongOtp }
        });
        assert.equal(fifthRes.status, 429);
        assert.equal(fifthRes.body.code, "OTP_MAX_ATTEMPTS_EXCEEDED");
        assert.equal(ctx.store.otps.length, 0);

        // Even with the previously valid OTP, locked challenge is gone
        const afterLock = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp: validOtp }
        });
        assert.equal(afterLock.status, 400);
    });

    await t.test("6 & 7. OTP expires strictly after 120s even before TTL sweep removes it", async () => {
        ctx.clock.advanceMs(61 * 1000);
        const resendRes = await ctx.request("POST", "/api/auth/resend-otp", {
            body: { email: "rohith@example.com" }
        });
        assert.equal(resendRes.status, 200);
        const freshOtp = ctx.emailService.sentEmails.at(-1).otp;

        // Advance exactly 120 seconds — document is still in `ctx.store.otps` (no TTL sweep ran)
        ctx.clock.advanceMs(120 * 1000);
        assert.equal(ctx.store.otps.length, 1);

        const expiredVerify = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp: freshOtp }
        });
        assert.equal(expiredVerify.status, 400);
        assert.equal(expiredVerify.body.code, "OTP_EXPIRED");
    });

    await t.test("12. Resending OTP replaces old challenge and invalidates old OTP", async () => {
        const resend1 = await ctx.request("POST", "/api/auth/resend-otp", {
            body: { email: "rohith@example.com" }
        });
        assert.equal(resend1.status, 200);
        const otp1 = ctx.emailService.sentEmails.at(-1).otp;

        ctx.clock.advanceMs(61 * 1000);
        const resend2 = await ctx.request("POST", "/api/auth/resend-otp", {
            body: { email: "rohith@example.com" }
        });
        assert.equal(resend2.status, 200);
        const otp2 = ctx.emailService.sentEmails.at(-1).otp;
        assert.equal(ctx.store.otps.length, 1, "Unique active challenge per user");

        if (otp1 !== otp2) {
            const oldVerify = await ctx.request("POST", "/api/auth/verify-otp", {
                body: { email: "rohith@example.com", otp: otp1 }
            });
            assert.equal(oldVerify.status, 400);
        }
    });

    await t.test("4, 8, 9 & 16. Concurrent OTP verification succeeds once, removes OTP, prevents replay", async () => {
        const activeOtp = ctx.emailService.sentEmails.at(-1).otp;

        const [r1, r2] = await Promise.all([
            ctx.request("POST", "/api/auth/verify-otp", {
                body: { email: "rohith@example.com", otp: activeOtp }
            }),
            ctx.request("POST", "/api/auth/verify-otp", {
                body: { email: "rohith@example.com", otp: activeOtp }
            })
        ]);

        const statuses = [r1.status, r2.status].sort();
        assert.deepEqual(statuses, [200, 400]);

        const winner = r1.status === 200 ? r1 : r2;
        assert.match(winner.body.resetToken, /^[a-f0-9]{64}$/);
        assert.equal(winner.body.expiresIn, 300);
        assert.equal(ctx.store.otps.length, 0, "OTP must be deleted immediately on success");
        assert.equal(ctx.store.resetTokens.length, 1);
        assert.notEqual(ctx.store.resetTokens[0].tokenHash, winner.body.resetToken);

        // OTP replay rejected
        const replay = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp: activeOtp }
        });
        assert.equal(replay.status, 400);

        // Reset token cannot be used as JWT Bearer access token
        const meWithResetToken = await ctx.request("GET", "/api/auth/me", {
            headers: { Authorization: `Bearer ${winner.body.resetToken}` }
        });
        assert.equal(meWithResetToken.status, 401);
    });

    await t.test("18. Reset token expires strictly after 5 minutes", async () => {
        ctx.clock.advanceMs(301 * 1000);
        const expiredTokenRes = await ctx.request("POST", "/api/auth/reset-password", {
            body: {
                resetToken: "a".repeat(64),
                newPassword: "NewStrongPassword@456",
                confirmPassword: "NewStrongPassword@456"
            }
        });
        assert.equal(expiredTokenRes.status, 400);

        // Issue a fresh OTP -> verify -> advance 5m -> reject
        await ctx.request("POST", "/api/auth/forgot-password", {
            body: { email: "rohith@example.com" }
        });
        const otp = ctx.emailService.sentEmails.at(-1).otp;
        const verifyRes = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp }
        });
        assert.equal(verifyRes.status, 200);
        const rt = verifyRes.body.resetToken;

        ctx.clock.advanceMs(300 * 1000);
        assert.equal(ctx.store.resetTokens.length, 1, "Doc still in store before TTL sweep");
        const lateReset = await ctx.request("POST", "/api/auth/reset-password", {
            body: {
                resetToken: rt,
                newPassword: "NewStrongPassword@456",
                confirmPassword: "NewStrongPassword@456"
            }
        });
        assert.equal(lateReset.status, 400);
        assert.equal(lateReset.body.code, "INVALID_OR_EXPIRED_RESET_TOKEN");
    });

    await t.test("19, 20, 21, 22, 23, 24, 25 & 28. Full reset, mismatch, replay, concurrency, revocation, login", async () => {
        ctx.clock.advanceMs(61 * 1000);
        await ctx.request("POST", "/api/auth/forgot-password", {
            body: { email: "rohith@example.com" }
        });
        const otp = ctx.emailService.sentEmails.at(-1).otp;
        const verifyRes = await ctx.request("POST", "/api/auth/verify-otp", {
            body: { email: "rohith@example.com", otp }
        });
        assert.equal(verifyRes.status, 200);
        const resetToken = verifyRes.body.resetToken;

        // 20. Password mismatch fails without consuming token
        const mismatchRes = await ctx.request("POST", "/api/auth/reset-password", {
            body: {
                resetToken,
                newPassword: "NewStrongPassword@789",
                confirmPassword: "DifferentPassword@789"
            }
        });
        assert.equal(mismatchRes.status, 400);
        assert.equal(mismatchRes.body.code, "PASSWORD_MISMATCH");
        assert.equal(ctx.store.resetTokens.length, 1);

        // Reusing current password fails cleanly
        const reuseCurrentRes = await ctx.request("POST", "/api/auth/reset-password", {
            body: {
                resetToken,
                newPassword: "OldStrongPassword@123",
                confirmPassword: "OldStrongPassword@123"
            }
        });
        assert.equal(reuseCurrentRes.status, 400);
        assert.equal(reuseCurrentRes.body.code, "PASSWORD_REUSE_NOT_ALLOWED");

        // 28. Concurrent password reset requests — only one succeeds
        const [resetA, resetB] = await Promise.all([
            ctx.request("POST", "/api/auth/reset-password", {
                body: {
                    resetToken,
                    newPassword: "NewStrongPassword@789",
                    confirmPassword: "NewStrongPassword@789"
                }
            }),
            ctx.request("POST", "/api/auth/reset-password", {
                body: {
                    resetToken,
                    newPassword: "NewStrongPassword@789",
                    confirmPassword: "NewStrongPassword@789"
                }
            })
        ]);
        assert.deepEqual([resetA.status, resetB.status].sort(), [200, 400]);

        const okReset = resetA.status === 200 ? resetA : resetB;
        assert.equal(okReset.body.success, true);
        assert.equal(okReset.body.accessToken, undefined, "Must NOT auto-login after reset");
        assert.equal(ctx.store.resetTokens.length, 0);

        // 19. Reset token replay rejected
        const replayReset = await ctx.request("POST", "/api/auth/reset-password", {
            body: {
                resetToken,
                newPassword: "AnotherStrongPassword@999",
                confirmPassword: "AnotherStrongPassword@999"
            }
        });
        assert.equal(replayReset.status, 400);

        // 24. Existing refresh tokens are revoked
        const refreshRes = await ctx.request("POST", "/api/auth/refresh", {
            headers: { Cookie: oldCookie }
        });
        assert.equal(refreshRes.status, 401);

        // 25. Existing JWT access token is immediately rejected (tokenVersion incremented)
        const meOldJwt = await ctx.request("GET", "/api/auth/me", {
            headers: { Authorization: `Bearer ${oldAccessToken}` }
        });
        assert.equal(meOldJwt.status, 401);

        // 22. Old password login rejected
        const oldLogin = await ctx.request("POST", "/api/auth/login", {
            body: { email: "rohith@example.com", password: "OldStrongPassword@123" }
        });
        assert.equal(oldLogin.status, 401);

        // 23. New password login succeeds
        const newLogin = await ctx.request("POST", "/api/auth/login", {
            body: { email: "rohith@example.com", password: "NewStrongPassword@789" }
        });
        assert.equal(newLogin.status, 200);
        assert.ok(newLogin.body.accessToken);
    });
});

test("15. SMTP failure cleans up only failed challenge without deleting newer challenge", async (t) => {
    const ctx = await startTestServer();
    t.after(ctx.close);

    await ctx.request("POST", "/api/auth/register", {
        body: {
            name: "Smtp Test",
            email: "smtp@example.com",
            password: "StrongPassword@123",
            confirmPassword: "StrongPassword@123"
        }
    });

    // Simulate a newer replacement challenge arriving while the first email send is failing
    ctx.emailService.setOnSendHook(async () => {
        ctx.store.otps[0].challengeId = "newer-replacement-challenge";
    });
    ctx.emailService.setShouldFail(new Error("SMTP temporarily down"));

    const res = await ctx.request("POST", "/api/auth/forgot-password", {
        body: { email: "smtp@example.com" }
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.message, "If the email is registered, a verification code will be sent.");
    assert.equal(ctx.store.otps.length, 1);
    assert.equal(ctx.store.otps[0].challengeId, "newer-replacement-challenge");

    // Normal failure deletes its own challenge and clears cooldown so retry works
    ctx.emailService.setOnSendHook(null);
    ctx.clock.advanceMs(61 * 1000);
    const res2 = await ctx.request("POST", "/api/auth/forgot-password", {
        body: { email: "smtp@example.com" }
    });
    assert.equal(res2.status, 200);
    // Still only the newer replacement challenge remains (failed one was deleted)
    assert.equal(ctx.store.otps.length, 0);
    assert.equal(ctx.otpCooldownStore.has("smtp@example.com"), false);
});

test("13. Hourly per-email rate limit persists across forgot-password and resend-otp", async (t) => {
    const ctx = await startTestServer({
        otpRequestEmailMax: 5,
        otpRequestEmailWindowMs: 60 * 60 * 1000,
        otpRequestIpMax: 100
    });
    t.after(ctx.close);

    for (let i = 0; i < 5; i += 1) {
        const endpoint = i % 2 === 0 ? "/api/auth/forgot-password" : "/api/auth/resend-otp";
        const res = await ctx.request("POST", endpoint, {
            body: { email: "ratelimit@example.com" }
        });
        assert.equal(res.status, 200);
        ctx.clock.advanceMs(61 * 1000);
    }

    const sixth = await ctx.request("POST", "/api/auth/forgot-password", {
        body: { email: "ratelimit@example.com" }
    });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.body.code, "RATE_LIMIT_EXCEEDED");
});

test("29. Database failure handling and NoSQL injection rejection", async (t) => {
    const ctx = await startTestServer();
    t.after(ctx.close);

    await ctx.request("POST", "/api/auth/register", {
        body: {
            name: "Db Fail",
            email: "dbfail@example.com",
            password: "StrongPassword@123",
            confirmPassword: "StrongPassword@123"
        }
    });

    // NoSQL operator key injection rejected
    const injectionRes = await ctx.request("POST", "/api/auth/forgot-password", {
        body: { email: { $ne: null } }
    });
    assert.equal(injectionRes.status, 400);
    assert.equal(injectionRes.body.code, "UNSAFE_INPUT_KEYS");

    // Non-6-digit OTP rejected
    const badOtpRes = await ctx.request("POST", "/api/auth/verify-otp", {
        body: { email: "dbfail@example.com", otp: "12345a" }
    });
    assert.equal(badOtpRes.status, 400);
    assert.equal(badOtpRes.body.code, "INVALID_OTP_FORMAT");

    // DB failure returns safe 500 without leaking internal stack/details
    ctx.store.setForceOtpError(new Error("Simulated MongoDB outage mongodb+srv://secret"));
    const dbErrRes = await ctx.request("POST", "/api/auth/forgot-password", {
        body: { email: "dbfail@example.com" }
    });
    assert.equal(dbErrRes.status, 500);
    assert.equal(dbErrRes.body.success, false);
    assert.ok(!JSON.stringify(dbErrRes.body).includes("mongodb+srv://secret"));
});

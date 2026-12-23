import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import bcrypt from "bcrypt";

import app from "../server.js";
import { createAuthService } from "../services/auth.service.js";
import { createAuthController } from "../controllers/auth.controller.js";
import { createAuthRouter } from "../routes/auth.routes.js";
import { createAuthenticateUser } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";
import { createAuthRateLimiters } from "../middleware/authRateLimit.middleware.js";
import { REFRESH_COOKIE_NAME } from "../services/token.service.js";

/**
 * Isolated in-memory Mongoose-compatible repository double.
 * Guarantees tests never touch the production `deploymind` MongoDB database.
 */
const createIsolatedAuthStore = () => {
    const users = [];
    const tokens = [];

    const matchesFilter = (doc, filter) => {
        for (const [key, val] of Object.entries(filter || {})) {
            if (val && typeof val === "object" && !(val instanceof mongoose.Types.ObjectId) && !(val instanceof Date)) {
                if ("$gt" in val) {
                    if (!(doc[key] instanceof Date) || !(doc[key] > val.$gt)) return false;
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

    const wrapQuery = (getResult, { hidePassword = true } = {}) => {
        let includePassword = !hidePassword;
        const api = {
            select(spec) {
                if (typeof spec === "string" && spec.includes("+passwordHash")) {
                    includePassword = true;
                }
                return api;
            },
            lean() {
                return Promise.resolve(getResult()).then((doc) => {
                    if (!doc) return null;
                    const copy = { ...doc };
                    if (!includePassword) delete copy.passwordHash;
                    return copy;
                });
            },
            then(resolve, reject) {
                return Promise.resolve(getResult())
                    .then((doc) => {
                        if (!doc) return null;
                        const wrapped = wrapUserDoc(doc);
                        if (!includePassword) delete wrapped.passwordHash;
                        return wrapped;
                    })
                    .then(resolve, reject);
            }
        };
        return api;
    };

    const UserModel = {
        async create(payload) {
            if (users.some((u) => u.email === payload.email)) {
                const dupErr = new Error("Duplicate key");
                dupErr.code = 11000;
                throw dupErr;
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
            if (update.$set) {
                Object.assign(users[idx], update.$set);
            }
            users[idx].updatedAt = new Date();
            return wrapQuery(() => users[idx]);
        },
        findOneAndUpdate(filter, update) {
            const idx = users.findIndex((u) => matchesFilter(u, filter));
            if (idx === -1) return wrapQuery(() => null);
            if (update.$set) Object.assign(users[idx], update.$set);
            users[idx].updatedAt = new Date();
            return wrapQuery(() => users[idx]);
        }
    };

    const RefreshTokenModel = {
        async create(payload) {
            const now = new Date();
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                userId: payload.userId,
                tokenHash: payload.tokenHash,
                sessionId: payload.sessionId,
                tokenFamilyId: payload.tokenFamilyId,
                userAgent: payload.userAgent ?? null,
                ipAddress: payload.ipAddress ?? null,
                expiresAt: payload.expiresAt,
                revokedAt: payload.revokedAt ?? null,
                replacedByTokenId: payload.replacedByTokenId ?? null,
                createdAt: now,
                updatedAt: now
            };
            tokens.push(doc);
            return { ...doc };
        },
        findOne(filter) {
            return {
                lean: async () => {
                    const found = tokens.find((t) => matchesFilter(t, filter));
                    return found ? { ...found } : null;
                }
            };
        },
        async findOneAndUpdate(filter, update, options = {}) {
            const idx = tokens.findIndex((t) => matchesFilter(t, filter));
            if (idx === -1) return null;
            const before = { ...tokens[idx] };
            if (update.$set) Object.assign(tokens[idx], update.$set);
            tokens[idx].updatedAt = new Date();
            return options.new === false ? before : { ...tokens[idx] };
        },
        async updateOne(filter, update) {
            const idx = tokens.findIndex((t) => matchesFilter(t, filter));
            if (idx === -1) return { modifiedCount: 0 };
            if (update.$set) Object.assign(tokens[idx], update.$set);
            tokens[idx].updatedAt = new Date();
            return { modifiedCount: 1 };
        },
        async updateMany(filter, update) {
            let count = 0;
            for (const doc of tokens) {
                if (matchesFilter(doc, filter)) {
                    if (update.$set) Object.assign(doc, update.$set);
                    doc.updatedAt = new Date();
                    count += 1;
                }
            }
            return { modifiedCount: count };
        },
        async exists(filter) {
            const found = tokens.find((t) => matchesFilter(t, filter));
            return found ? { _id: found._id } : null;
        }
    };

    return { users, tokens, UserModel, RefreshTokenModel };
};

const startIsolatedAuthServer = async (rateLimitOverrides = {}) => {
    const store = createIsolatedAuthStore();
    const authService = createAuthService({
        UserModel: store.UserModel,
        RefreshTokenModel: store.RefreshTokenModel
    });
    const controller = createAuthController(authService);
    const authenticateUser = createAuthenticateUser({
        UserModel: store.UserModel,
        RefreshTokenModel: store.RefreshTokenModel
    });
    const limiters = createAuthRateLimiters({
        registerMax: 50,
        loginMax: 50,
        refreshMax: 50,
        passwordChangeMax: 50,
        ...rateLimitOverrides
    });
    const authRouter = createAuthRouter({ controller, authenticateUser, limiters });

    const testApp = express();
    testApp.use(express.json());
    testApp.use(cookieParser());
    testApp.use("/api/auth", authRouter);
    testApp.get("/api/test-admin", authenticateUser, authorizeRoles("admin"), (req, res) => {
        res.json({ success: true, user: req.user });
    });

    const server = http.createServer(testApp);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    return {
        baseUrl: `http://127.0.0.1:${port}`,
        store,
        close: () => new Promise((resolve) => server.close(resolve))
    };
};

const withAuthEnv = async (envPatch, fn) => {
    const saved = { ...process.env };
    process.env.JWT_ACCESS_SECRET = "test_super_strong_jwt_access_secret_at_least_32_chars";
    process.env.JWT_ACCESS_EXPIRES_IN = "15m";
    process.env.REFRESH_TOKEN_EXPIRES_DAYS = "7";
    process.env.BCRYPT_SALT_ROUNDS = "10";
    process.env.JWT_ISSUER = "deploymind";
    process.env.JWT_AUDIENCE = "deploymind-client";
    process.env.CLIENT_URL = "http://localhost:5173";
    process.env.ADMIN_URL = "http://localhost:5174";
    process.env.NODE_ENV = "test";
    for (const [k, v] of Object.entries(envPatch || {})) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    try {
        await fn();
    } finally {
        for (const k of Object.keys(process.env)) {
            if (!(k in saved)) delete process.env[k];
        }
        Object.assign(process.env, saved);
    }
};

const extractCookiePair = (res) => {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    const target = setCookies.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
    if (!target) return null;
    const [pair, ...attrs] = target.split(";").map((s) => s.trim());
    return { pair, attrs, raw: target };
};

test("Auth HTTP integration: registration, login, cookies, RBAC, profile, refresh rotation, replay, concurrent refresh, logout, and password change", async () => {
    await withAuthEnv({}, async () => {
        const srv = await startIsolatedAuthServer();
        try {
            // 1. Successful registration (no auto-login, role hardcoded to client)
            const regRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "  Rohith  ",
                    email: "Rohith@Example.com",
                    password: "Example@12345",
                    confirmPassword: "Example@12345"
                })
            });
            const regBody = await regRes.json();
            assert.equal(regRes.status, 201);
            assert.equal(regBody.success, true);
            assert.equal(regBody.user.role, "client");
            assert.equal(regBody.user.status, "active");
            assert.equal(regBody.user.email, "rohith@example.com");
            assert.equal("passwordHash" in regBody.user, false);
            assert.equal("accessToken" in regBody, false);
            assert.equal(extractCookiePair(regRes), null);

            // Verify bcrypt hashed password stored in DB
            assert.equal(srv.store.users.length, 1);
            assert.notEqual(srv.store.users[0].passwordHash, "Example@12345");
            assert.equal(await bcrypt.compare("Example@12345", srv.store.users[0].passwordHash), true);

            // 2. Duplicate email -> 409
            const dupRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Rohith 2",
                    email: "rohith@example.com",
                    password: "Example@12345",
                    confirmPassword: "Example@12345"
                })
            });
            assert.equal(dupRes.status, 409);

            // 3. Unauthorized admin registration attempt -> 403
            const adminRegRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Hacker",
                    email: "hacker@example.com",
                    password: "Example@12345",
                    confirmPassword: "Example@12345",
                    role: "admin"
                })
            });
            assert.equal(adminRegRes.status, 403);

            // 4. Invalid email, weak password, >72 byte password, mismatch
            const badEmailRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "User",
                    email: "bad-email",
                    password: "Example@12345",
                    confirmPassword: "Example@12345"
                })
            });
            assert.equal(badEmailRes.status, 400);

            const longPass = "A1!a".repeat(19);
            const longRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "User",
                    email: "long@example.com",
                    password: longPass,
                    confirmPassword: longPass
                })
            });
            assert.equal(longRes.status, 400);
            assert.equal((await longRes.json()).code, "PASSWORD_TOO_LONG");

            // 5. Login failure (generic message, never reveals email existence)
            const badLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "nobody@example.com", password: "Example@12345" })
            });
            const badLoginBody = await badLoginRes.json();
            assert.equal(badLoginRes.status, 401);
            assert.equal(badLoginBody.message, "Invalid email or password.");

            // 6. Successful login + cookie security check
            const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "ROHITH@example.com", password: "Example@12345" })
            });
            const loginBody = await loginRes.json();
            assert.equal(loginRes.status, 200);
            assert.ok(loginBody.accessToken);
            assert.equal(loginBody.user.role, "client");
            assert.equal("passwordHash" in loginBody.user, false);
            assert.equal("refreshToken" in loginBody, false);

            const cookie1 = extractCookiePair(loginRes);
            assert.ok(cookie1);
            assert.ok(cookie1.attrs.includes("HttpOnly"));
            assert.ok(cookie1.attrs.some((a) => a.toLowerCase() === "path=/api/auth"));
            assert.ok(cookie1.attrs.some((a) => a.toLowerCase() === "samesite=lax"));

            // Ensure raw refresh token is NEVER stored in DB
            const rawToken1 = decodeURIComponent(cookie1.pair.split("=")[1]);
            assert.notEqual(srv.store.tokens[0].tokenHash, rawToken1);

            // 7. GET /api/auth/me
            const meRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
                headers: { Authorization: `Bearer ${loginBody.accessToken}` }
            });
            const meBody = await meRes.json();
            assert.equal(meRes.status, 200);
            assert.equal(meBody.user.email, "rohith@example.com");
            assert.equal("passwordHash" in meBody.user, false);

            // 8. Role-based authorization check (client blocked from admin route)
            const adminDenyRes = await fetch(`${srv.baseUrl}/api/test-admin`, {
                headers: { Authorization: `Bearer ${loginBody.accessToken}` }
            });
            assert.equal(adminDenyRes.status, 403);

            // 9. Profile update & mass assignment protection
            const profFailRes = await fetch(`${srv.baseUrl}/api/auth/profile`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${loginBody.accessToken}`
                },
                body: JSON.stringify({ name: "Rohith Kumar", role: "admin" })
            });
            assert.equal(profFailRes.status, 403);

            const profRes = await fetch(`${srv.baseUrl}/api/auth/profile`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${loginBody.accessToken}`
                },
                body: JSON.stringify({ name: "Rohith Kumar" })
            });
            assert.equal(profRes.status, 200);
            assert.equal((await profRes.json()).user.name, "Rohith Kumar");

            // 10. Refresh token rotation
            const refRes = await fetch(`${srv.baseUrl}/api/auth/refresh`, {
                method: "POST",
                headers: { Cookie: cookie1.pair, Origin: "http://localhost:5173" }
            });
            const refBody = await refRes.json();
            assert.equal(refRes.status, 200);
            assert.ok(refBody.accessToken);
            const cookie2 = extractCookiePair(refRes);
            assert.ok(cookie2);
            assert.notEqual(cookie2.pair, cookie1.pair);

            // 11. Refresh token replay detection revokes entire token family
            const replayRes = await fetch(`${srv.baseUrl}/api/auth/refresh`, {
                method: "POST",
                headers: { Cookie: cookie1.pair }
            });
            assert.equal(replayRes.status, 401);
            assert.equal((await replayRes.json()).code, "REFRESH_TOKEN_REUSED");

            // Even cookie2 from the same family must now fail!
            const familyRevokedRes = await fetch(`${srv.baseUrl}/api/auth/refresh`, {
                method: "POST",
                headers: { Cookie: cookie2.pair }
            });
            assert.equal(familyRevokedRes.status, 401);

            // 12. Concurrent refresh attempts: login fresh, send 2 parallel refreshes -> 1 wins, 1 fails
            const login2Res = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "Example@12345" })
            });
            const login2Body = await login2Res.json();
            const c2 = extractCookiePair(login2Res);

            const [concA, concB] = await Promise.all([
                fetch(`${srv.baseUrl}/api/auth/refresh`, { method: "POST", headers: { Cookie: c2.pair } }),
                fetch(`${srv.baseUrl}/api/auth/refresh`, { method: "POST", headers: { Cookie: c2.pair } })
            ]);
            const statuses = [concA.status, concB.status].sort((a, b) => a - b);
            assert.deepEqual(statuses, [200, 401]);

            // 13. Logout invalidates current session & access token too
            const login3Res = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "Example@12345" })
            });
            const login3Body = await login3Res.json();
            const c3 = extractCookiePair(login3Res);

            const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
                method: "POST",
                headers: { Cookie: c3.pair }
            });
            assert.equal(logoutRes.status, 200);

            // Already logged-out session safely returns 200
            const logoutAgainRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
                method: "POST",
                headers: { Cookie: c3.pair }
            });
            assert.equal(logoutAgainRes.status, 200);

            // Access token from logged-out session is rejected
            const meAfterLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
                headers: { Authorization: `Bearer ${login3Body.accessToken}` }
            });
            assert.equal(meAfterLogout.status, 401);
            assert.equal((await meAfterLogout.json()).code, "SESSION_REVOKED");

            // 14. Logout-all + Change Password + Login with new password
            const login4Res = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "Example@12345" })
            });
            const login4Body = await login4Res.json();

            const logoutAllRes = await fetch(`${srv.baseUrl}/api/auth/logout-all`, {
                method: "POST",
                headers: { Authorization: `Bearer ${login4Body.accessToken}` }
            });
            assert.equal(logoutAllRes.status, 200);

            const meAfterLogoutAll = await fetch(`${srv.baseUrl}/api/auth/me`, {
                headers: { Authorization: `Bearer ${login4Body.accessToken}` }
            });
            assert.equal(meAfterLogoutAll.status, 401);

            // Login again, reject reusing current password, then change password
            const login5Res = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "Example@12345" })
            });
            const login5Body = await login5Res.json();

            const reusePwRes = await fetch(`${srv.baseUrl}/api/auth/change-password`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${login5Body.accessToken}`
                },
                body: JSON.stringify({
                    currentPassword: "Example@12345",
                    newPassword: "Example@12345",
                    confirmPassword: "Example@12345"
                })
            });
            assert.equal(reusePwRes.status, 400);
            assert.equal((await reusePwRes.json()).code, "PASSWORD_REUSE_NOT_ALLOWED");

            const changePwRes = await fetch(`${srv.baseUrl}/api/auth/change-password`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${login5Body.accessToken}`
                },
                body: JSON.stringify({
                    currentPassword: "Example@12345",
                    newPassword: "NewExample@12345",
                    confirmPassword: "NewExample@12345"
                })
            });
            assert.equal(changePwRes.status, 200);

            // Previous token invalidated
            const oldTokenAfterPw = await fetch(`${srv.baseUrl}/api/auth/me`, {
                headers: { Authorization: `Bearer ${login5Body.accessToken}` }
            });
            assert.equal(oldTokenAfterPw.status, 401);

            // Old password fails, new password succeeds
            const oldPwLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "Example@12345" })
            });
            assert.equal(oldPwLogin.status, 401);

            const newPwLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "NewExample@12345" })
            });
            assert.equal(newPwLogin.status, 200);

            // 15. Suspended & deleted accounts rejected on login
            srv.store.users[0].status = "suspended";
            const suspLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "NewExample@12345" })
            });
            assert.equal(suspLogin.status, 403);

            srv.store.users[0].status = "deleted";
            const delLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "NewExample@12345" })
            });
            assert.equal(delLogin.status, 403);

            // 16. Expired refresh token check
            srv.store.users[0].status = "active";
            const login6Res = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "rohith@example.com", password: "NewExample@12345" })
            });
            const c6 = extractCookiePair(login6Res);
            srv.store.tokens.at(-1).expiresAt = new Date(Date.now() - 5000);
            const expRefRes = await fetch(`${srv.baseUrl}/api/auth/refresh`, {
                method: "POST",
                headers: { Cookie: c6.pair }
            });
            assert.equal(expRefRes.status, 401);
            assert.equal((await expRefRes.json()).code, "REFRESH_TOKEN_EXPIRED");
        } finally {
            await srv.close();
        }
    });
});

test("Auth rate limiting, production Secure cookie flag, and server.js mount check", async () => {
    await withAuthEnv({ NODE_ENV: "production" }, async () => {
        const srv = await startIsolatedAuthServer({ loginMax: 2 });
        try {
            // Production cookie has Secure flag
            await fetch(`${srv.baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Prod User",
                    email: "prod@example.com",
                    password: "Example@12345",
                    confirmPassword: "Example@12345"
                })
            });

            const loginOk = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "prod@example.com", password: "Example@12345" })
            });
            assert.equal(loginOk.status, 200);
            const prodCookie = extractCookiePair(loginOk);
            assert.ok(prodCookie.attrs.includes("Secure"));

            // 2nd login hits limit threshold, 3rd returns 429 RATE_LIMIT_EXCEEDED
            await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "prod@example.com", password: "WrongPassword@1" })
            });
            const rateLimited = await fetch(`${srv.baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "prod@example.com", password: "WrongPassword@1" })
            });
            assert.equal(rateLimited.status, 429);
            assert.equal((await rateLimited.json()).code, "RATE_LIMIT_EXCEEDED");
        } finally {
            await srv.close();
        }
    });

    // Verify server.js mounts /api/auth without touching DB (validation & unauthenticated guard)
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
        const resMe = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
        assert.equal(resMe.status, 401);
        assert.equal((await resMe.json()).code, "AUTHENTICATION_REQUIRED");

        const resBadReg = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "X" })
        });
        assert.equal(resBadReg.status, 400);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

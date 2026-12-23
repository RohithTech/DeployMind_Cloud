import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";

import { createAuthenticateUser, verifyTrustedOrigin } from "../middleware/auth.middleware.js";
import { authorizeRoles } from "../middleware/role.middleware.js";
import { createAuthRateLimiters } from "../middleware/authRateLimit.middleware.js";
import { signAccessToken } from "../services/token.service.js";

const makeRes = () => {
    const headers = {};
    const res = {
        statusCode: 200,
        body: null,
        headers,
        setHeader(k, v) {
            headers[k.toLowerCase()] = v;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
};

const makeReq = ({ headers = {}, user = null } = {}) => ({
    user,
    get(name) {
        return headers[name.toLowerCase()];
    }
});

const withAuthEnv = async (fn) => {
    const saved = { ...process.env };
    process.env.JWT_ACCESS_SECRET = "test_super_strong_jwt_access_secret_at_least_32_chars";
    process.env.JWT_ACCESS_EXPIRES_IN = "15m";
    process.env.JWT_ISSUER = "deploymind";
    process.env.JWT_AUDIENCE = "deploymind-client";
    process.env.CLIENT_URL = "http://localhost:5173";
    process.env.ADMIN_URL = "http://localhost:5174";
    process.env.NODE_ENV = "test";
    try {
        await fn();
    } finally {
        for (const k of Object.keys(process.env)) {
            if (!(k in saved)) delete process.env[k];
        }
        Object.assign(process.env, saved);
    }
};

test("authenticateUser verifies JWT, user status, tokenVersion, passwordChangedAt, and active session", async () => {
    await withAuthEnv(async () => {
        const userId = new mongoose.Types.ObjectId();
        const baseUser = {
            _id: userId,
            name: "Rohith",
            email: "rohith@example.com",
            role: "client",
            status: "active",
            tokenVersion: 0,
            passwordChangedAt: null
        };

        let mockUser = { ...baseUser };
        let sessionActive = true;

        const authenticate = createAuthenticateUser({
            UserModel: {
                findById: () => ({ lean: async () => mockUser })
            },
            RefreshTokenModel: {
                exists: async () => (sessionActive ? { _id: "rt-1" } : null)
            }
        });

        // 1. Valid Bearer token
        const token = signAccessToken({
            userId,
            sessionId: "sess-123",
            tokenVersion: 0,
            role: "client"
        });
        const req1 = makeReq({ headers: { authorization: `Bearer ${token}` } });
        const res1 = makeRes();
        let nextCalled = false;
        await authenticate(req1, res1, () => {
            nextCalled = true;
        });
        assert.equal(nextCalled, true);
        assert.equal(req1.user.id, String(userId));
        assert.equal(req1.user.role, "client");
        assert.equal(req1.user.sessionId, "sess-123");

        // 2. Missing token -> 401
        const resMissing = makeRes();
        await authenticate(makeReq(), resMissing, () => {});
        assert.equal(resMissing.statusCode, 401);
        assert.equal(resMissing.body.code, "AUTHENTICATION_REQUIRED");

        // 3. Invalid token -> 401
        const resInvalid = makeRes();
        await authenticate(makeReq({ headers: { authorization: "Bearer invalid.jwt.value" } }), resInvalid, () => {});
        assert.equal(resInvalid.statusCode, 401);
        assert.equal(resInvalid.body.code, "INVALID_ACCESS_TOKEN");

        // 4. Expired token -> 401 TOKEN_EXPIRED
        const expiredToken = jwt.sign(
            { sid: "sess-123", tv: 0, role: "client" },
            process.env.JWT_ACCESS_SECRET,
            {
                algorithm: "HS256",
                subject: String(userId),
                expiresIn: -10,
                issuer: "deploymind",
                audience: "deploymind-client"
            }
        );
        const resExpired = makeRes();
        await authenticate(makeReq({ headers: { authorization: `Bearer ${expiredToken}` } }), resExpired, () => {});
        assert.equal(resExpired.statusCode, 401);
        assert.equal(resExpired.body.code, "TOKEN_EXPIRED");

        // 5. Revoked session -> 401 SESSION_REVOKED
        sessionActive = false;
        const resRevoked = makeRes();
        await authenticate(makeReq({ headers: { authorization: `Bearer ${token}` } }), resRevoked, () => {});
        assert.equal(resRevoked.statusCode, 401);
        assert.equal(resRevoked.body.code, "SESSION_REVOKED");
        sessionActive = true;

        // 6. Token version mismatch (logout-all / password change) -> 401 TOKEN_REVOKED
        mockUser = { ...baseUser, tokenVersion: 1 };
        const resTv = makeRes();
        await authenticate(makeReq({ headers: { authorization: `Bearer ${token}` } }), resTv, () => {});
        assert.equal(resTv.statusCode, 401);
        assert.equal(resTv.body.code, "TOKEN_REVOKED");

        // 7. Suspended user -> 403 ACCOUNT_INACTIVE
        mockUser = { ...baseUser, status: "suspended" };
        const resSusp = makeRes();
        await authenticate(makeReq({ headers: { authorization: `Bearer ${token}` } }), resSusp, () => {});
        assert.equal(resSusp.statusCode, 403);
        assert.equal(resSusp.body.code, "ACCOUNT_INACTIVE");

        // 8. Role always comes from MongoDB user, never forged JWT role claim
        mockUser = { ...baseUser, role: "client" };
        const forgedRoleToken = signAccessToken({
            userId,
            sessionId: "sess-123",
            tokenVersion: 0,
            role: "admin"
        });
        const reqForged = makeReq({ headers: { authorization: `Bearer ${forgedRoleToken}` } });
        await authenticate(reqForged, makeRes(), () => {});
        assert.equal(reqForged.user.role, "client");
    });
});

test("authorizeRoles and verifyTrustedOrigin enforce RBAC and CSRF origin checks", async () => {
    await withAuthEnv(async () => {
        const adminOnly = authorizeRoles("admin");
        const clientOrAdmin = authorizeRoles("client", "admin");

        const resUnauth = makeRes();
        adminOnly(makeReq(), resUnauth, () => {});
        assert.equal(resUnauth.statusCode, 401);

        const resForbidden = makeRes();
        adminOnly(makeReq({ user: { id: "1", role: "client" } }), resForbidden, () => {});
        assert.equal(resForbidden.statusCode, 403);
        assert.equal(resForbidden.body.code, "FORBIDDEN");

        let allowed = false;
        adminOnly(makeReq({ user: { id: "1", role: "admin" } }), makeRes(), () => {
            allowed = true;
        });
        assert.equal(allowed, true);

        let allowedClient = false;
        clientOrAdmin(makeReq({ user: { id: "1", role: "client" } }), makeRes(), () => {
            allowedClient = true;
        });
        assert.equal(allowedClient, true);

        // CSRF trusted origin
        const resBadOrigin = makeRes();
        verifyTrustedOrigin(makeReq({ headers: { origin: "https://evil.example" } }), resBadOrigin, () => {});
        assert.equal(resBadOrigin.statusCode, 403);
        assert.equal(resBadOrigin.body.code, "CSRF_ORIGIN_MISMATCH");

        let originOk = false;
        verifyTrustedOrigin(makeReq({ headers: { origin: "http://localhost:5173" } }), makeRes(), () => {
            originOk = true;
        });
        assert.equal(originOk, true);

        const resCrossSite = makeRes();
        verifyTrustedOrigin(makeReq({ headers: { "sec-fetch-site": "cross-site" } }), resCrossSite, () => {});
        assert.equal(resCrossSite.statusCode, 403);
        assert.equal(resCrossSite.body.code, "CSRF_BLOCKED");

        const limiters = createAuthRateLimiters({ loginMax: 2 });
        assert.equal(typeof limiters.loginRateLimiter, "function");
    });
});

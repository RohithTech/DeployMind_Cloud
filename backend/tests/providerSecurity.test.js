import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import bcrypt from "bcrypt";

import {
    consumeSecurityGrant,
    createSecurityGrant
} from "../services/oauthTransaction.service.js";
import { createAuthService } from "../services/auth.service.js";

const snapshotEnv = () => ({ ...process.env });
const restoreEnv = (snapshot) => {
    for (const key of Object.keys(process.env)) {
        if (!(key in snapshot)) delete process.env[key];
    }
    Object.assign(process.env, snapshot);
};

const createMockRedis = () => {
    const store = new Map();
    return {
        store,
        async ping() {
            return "PONG";
        },
        async set(key, value, exFlag, _ttl, nxFlag) {
            if (exFlag !== "EX" || nxFlag !== "NX") throw new Error("Expected EX NX");
            if (store.has(key)) return null;
            store.set(key, value);
            return "OK";
        },
        async eval(_script, _numKeys, key, purpose, userId, sessionId) {
            const raw = store.get(key);
            if (!raw) return null;
            let parsed;
            try {
                parsed = JSON.parse(raw);
            } catch {
                store.delete(key);
                return "CORRUPT";
            }
            if (
                parsed.purpose !== purpose ||
                parsed.userId !== userId ||
                parsed.sessionId !== sessionId
            ) {
                return "GRANT_MISMATCH";
            }
            store.delete(key);
            return raw;
        }
    };
};

const createFakeModels = (initialUsers = []) => {
    const users = initialUsers.map((u) => ({ ...u }));
    const refreshTokens = [{ _id: "rt1", userId: initialUsers[0]?._id || "u1", revokedAt: null }];

    const wrap = (doc) => ({
        ...doc,
        async save() {
            const idx = users.findIndex((u) => String(u._id) === String(doc._id));
            if (idx >= 0) users[idx] = { ...doc };
            return this;
        }
    });

    const matchesFilter = (u, filter) => {
        if (filter._id && String(u._id) !== String(filter._id)) return false;
        if (filter.status && u.status !== filter.status) return false;
        if (filter.googleId) {
            if (typeof filter.googleId === "string" && u.googleId !== filter.googleId) return false;
            if (filter.googleId.$exists === false && u.googleId !== undefined) return false;
            if (filter.googleId.$type === "string" && typeof u.googleId !== "string") return false;
        }
        if (filter.passwordHash) {
            if (filter.passwordHash.$exists === false && u.passwordHash !== undefined) return false;
            if (filter.passwordHash.$type === "string" && typeof u.passwordHash !== "string") return false;
        }
        return true;
    };

    const UserModel = {
        users,
        findById(id) {
            const find = () => {
                const u = users.find((x) => String(x._id) === String(id));
                return u ? wrap(u) : null;
            };
            return {
                select() {
                    return {
                        then(res, rej) { return Promise.resolve(find()).then(res, rej); },
                        lean() { return Promise.resolve(find()); }
                    };
                },
                lean() { return Promise.resolve(find()); }
            };
        },
        findOne(query) {
            const find = () => {
                const u = users.find((x) => matchesFilter(x, query));
                return u ? wrap(u) : null;
            };
            return {
                select() {
                    return {
                        then(res, rej) { return Promise.resolve(find()).then(res, rej); },
                        lean() { return Promise.resolve(find()); }
                    };
                },
                lean() { return Promise.resolve(find()); }
            };
        },
        findOneAndUpdate(filter, update) {
            const execute = () => {
                const idx = users.findIndex((u) => matchesFilter(u, filter));
                if (idx < 0) return null;
                const next = { ...users[idx] };
                if (update.$set) Object.assign(next, update.$set);
                if (update.$unset) {
                    for (const k of Object.keys(update.$unset)) delete next[k];
                }
                if (update.$addToSet) {
                    for (const [k, v] of Object.entries(update.$addToSet)) {
                        const arr = Array.isArray(next[k]) ? [...next[k]] : [];
                        if (!arr.includes(v)) arr.push(v);
                        next[k] = arr;
                    }
                }
                if (update.$pull) {
                    for (const [k, v] of Object.entries(update.$pull)) {
                        next[k] = (Array.isArray(next[k]) ? next[k] : []).filter((item) => item !== v);
                    }
                }
                if (update.$inc) {
                    for (const [k, v] of Object.entries(update.$inc)) {
                        next[k] = (next[k] || 0) + v;
                    }
                }
                users[idx] = next;
                return wrap(next);
            };
            return {
                select() {
                    return {
                        then(res, rej) { return Promise.resolve(execute()).then(res, rej); },
                        lean() { return Promise.resolve(execute()); }
                    };
                },
                then(res, rej) { return Promise.resolve(execute()).then(res, rej); }
            };
        }
    };

    const RefreshTokenModel = {
        tokens: refreshTokens,
        async updateMany(filter, update) {
            for (const t of refreshTokens) {
                if (String(t.userId) === String(filter.userId) && t.revokedAt === null) {
                    Object.assign(t, update.$set);
                }
            }
        }
    };

    return { UserModel, RefreshTokenModel };
};

describe("Redis security verification grants", () => {
    it("binds grant to purpose, userId, and sessionId and consumes strictly once", async () => {
        const redis = createMockRedis();
        const { grantToken } = await createSecurityGrant({
            purpose: "create_password",
            userId: "u1",
            sessionId: "sid-1",
            redisClient: redis
        });

        // Wrong session must fail WITHOUT deleting the valid grant
        await assert.rejects(
            () =>
                consumeSecurityGrant({
                    grantToken,
                    expectedPurpose: "create_password",
                    expectedUserId: "u1",
                    expectedSessionId: "sid-other",
                    redisClient: redis
                }),
            (err) => err.status === 403 && err.code === "SECURITY_GRANT_MISMATCH"
        );
        assert.equal(redis.store.size, 1);

        // Exact match consumes atomically
        const consumed = await consumeSecurityGrant({
            grantToken,
            expectedPurpose: "create_password",
            expectedUserId: "u1",
            expectedSessionId: "sid-1",
            redisClient: redis
        });
        assert.equal(consumed.purpose, "create_password");
        assert.equal(redis.store.size, 0);

        // Replay fails
        await assert.rejects(
            () =>
                consumeSecurityGrant({
                    grantToken,
                    expectedPurpose: "create_password",
                    expectedUserId: "u1",
                    expectedSessionId: "sid-1",
                    redisClient: redis
                }),
            (err) => err.status === 403 && err.code === "SECURITY_GRANT_INVALID"
        );
    });
});

describe("Provider-aware capabilities, first password, and Google link/disconnect", () => {
    let savedEnv;

    beforeEach(() => {
        savedEnv = snapshotEnv();
        process.env.JWT_ACCESS_SECRET = "a".repeat(64);
        process.env.BCRYPT_SALT_ROUNDS = "10";
    });

    afterEach(() => {
        restoreEnv(savedEnv);
    });

    it("returns accurate capabilities for Google-only user and blocks Change Password", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Google User",
                email: "g@example.com",
                googleId: "sub-1",
                authProviders: ["google"],
                role: "client",
                status: "active",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        const { user } = await service.getCurrentUserProfile({ userId: "u1" });
        assert.equal(user.hasPassword, false);
        assert.equal(user.googleConnected, true);
        assert.equal(user.canChangePassword, false);
        assert.equal(user.canCreatePassword, true);
        assert.equal(user.canConnectGoogle, false);
        assert.equal(user.canDisconnectGoogle, false);
        assert.equal(user.passwordHash, undefined);
        assert.equal(user.googleId, undefined);

        await assert.rejects(
            () =>
                service.changeUserPassword({
                    userId: "u1",
                    rawBody: {
                        currentPassword: "anything",
                        newPassword: "StrongPassword#123",
                        confirmPassword: "StrongPassword#123"
                    }
                }),
            (err) => err.status === 400 && err.code === "PASSWORD_NOT_CONFIGURED"
        );

        await assert.rejects(
            () =>
                service.disconnectGoogleAccount({
                    userId: "u1",
                    rawBody: { currentPassword: "anything" }
                }),
            (err) => err.status === 400 && err.code === "CANNOT_DISCONNECT_LAST_AUTH_METHOD"
        );
    });

    it("creates first password for Google-only user, revokes sessions, and prevents overwrite", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Google User",
                email: "g@example.com",
                googleId: "sub-1",
                authProviders: ["google"],
                role: "client",
                status: "active",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        // Reject mismatched Google subject
        await assert.rejects(
            () =>
                service.verifyGoogleReauthForPasswordCreation({
                    userId: "u1",
                    googleSub: "sub-attacker"
                }),
            (err) => err.status === 403 && err.code === "GOOGLE_IDENTITY_MISMATCH"
        );

        await service.verifyGoogleReauthForPasswordCreation({
            userId: "u1",
            googleSub: "sub-1"
        });

        await service.createFirstPassword({
            userId: "u1",
            rawBody: {
                newPassword: "StrongPassword#123",
                confirmPassword: "StrongPassword#123"
            }
        });

        assert.deepEqual(UserModel.users[0].authProviders.sort(), ["google", "local"]);
        assert.equal(UserModel.users[0].tokenVersion, 1);
        assert.ok(RefreshTokenModel.tokens[0].revokedAt instanceof Date);

        // Concurrent/repeat attempt must NOT overwrite existing password
        await assert.rejects(
            () =>
                service.createFirstPassword({
                    userId: "u1",
                    rawBody: {
                        newPassword: "AnotherStrong#456",
                        confirmPassword: "AnotherStrong#456"
                    }
                }),
            (err) => err.status === 409 && err.code === "PASSWORD_ALREADY_CONFIGURED"
        );
    });

    it("connects Google to password user, blocks duplicate Google link, and disconnects safely", async () => {
        const hash = await bcrypt.hash("ValidCurrent#123", 10);
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Local User",
                email: "local@example.com",
                passwordHash: hash,
                authProviders: ["local"],
                role: "client",
                status: "active",
                tokenVersion: 0
            },
            {
                _id: "u2",
                name: "Other Google",
                email: "other@example.com",
                googleId: "sub-taken",
                authProviders: ["google"],
                role: "client",
                status: "active",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        // Reject linking a Google account already owned by u2
        await assert.rejects(
            () =>
                service.linkGoogleAccountToUser({
                    userId: "u1",
                    identity: { sub: "sub-taken", emailVerified: true }
                }),
            (err) => err.status === 409 && err.code === "GOOGLE_ACCOUNT_ALREADY_LINKED"
        );

        // Link fresh Google identity to u1 -> dual-provider
        const linked = await service.linkGoogleAccountToUser({
            userId: "u1",
            identity: { sub: "sub-u1-google", emailVerified: true, picture: "https://lh3.googleusercontent.com/a.png" }
        });
        assert.equal(linked.user.hasPassword, true);
        assert.equal(linked.user.googleConnected, true);
        assert.equal(linked.user.canChangePassword, true);
        assert.equal(linked.user.canCreatePassword, false);
        assert.equal(linked.user.canConnectGoogle, false);
        assert.equal(linked.user.canDisconnectGoogle, true);

        // Disconnect Google after password confirmation -> password-only
        const disconnected = await service.disconnectGoogleAccount({
            userId: "u1",
            rawBody: { currentPassword: "ValidCurrent#123" }
        });
        assert.equal(disconnected.user.hasPassword, true);
        assert.equal(disconnected.user.googleConnected, false);
        assert.equal(disconnected.user.canConnectGoogle, true);
        assert.equal(disconnected.user.canDisconnectGoogle, false);
        assert.equal(disconnected.user.id, "u1");
    });
});

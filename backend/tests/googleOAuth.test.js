import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it, beforeEach, afterEach } from "node:test";

import {
    GOOGLE_OAUTH_SCOPES,
    getGoogleOAuthConfig,
    resetGoogleOAuthClient,
    validateGoogleOAuthRedirectUri
} from "../config/googleOAuth.js";
import {
    GOOGLE_OAUTH_BINDING_COOKIE_NAME,
    GOOGLE_OAUTH_COOKIE_PATH,
    OAUTH_TX_NAMESPACE,
    consumeOAuthTransaction,
    createOAuthTransaction,
    getGoogleOAuthBindingCookieOptions,
    sanitizeOAuthReturnPath
} from "../services/oauthTransaction.service.js";
import {
    buildGoogleAuthorizationUrl,
    createCodeChallengeS256,
    verifyGoogleIdToken
} from "../services/googleAuth.service.js";
import { createAuthService } from "../services/auth.service.js";
import { createAuthController } from "../controllers/auth.controller.js";
import { REFRESH_COOKIE_NAME } from "../services/token.service.js";

const snapshotEnv = () => ({ ...process.env });
const restoreEnv = (snapshot) => {
    for (const key of Object.keys(process.env)) {
        if (!(key in snapshot)) {
            delete process.env[key];
        }
    }
    Object.assign(process.env, snapshot);
};

// Minimal in-memory mock Redis supporting ping, set(EX, NX), and Lua consume
const createMockRedis = () => {
    const store = new Map();
    return {
        store,
        async ping() {
            return "PONG";
        },
        async set(key, value, exFlag, _ttl, nxFlag) {
            if (exFlag !== "EX" || nxFlag !== "NX") {
                throw new Error("Expected EX NX");
            }
            if (store.has(key)) {
                return null;
            }
            store.set(key, value);
            return "OK";
        },
        async eval(_script, _numKeys, key, expectedBindingHash) {
            const raw = store.get(key);
            if (!raw) {
                return null;
            }
            let parsed;
            try {
                parsed = JSON.parse(raw);
            } catch {
                store.delete(key);
                return "CORRUPT";
            }
            if (parsed.bindingHash !== expectedBindingHash) {
                return "BINDING_MISMATCH";
            }
            store.delete(key);
            return raw;
        }
    };
};

const createMockResponse = () => {
    const res = {
        statusCode: 200,
        body: null,
        redirectUrl: null,
        cookies: {},
        clearedCookies: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
        redirect(code, url) {
            this.statusCode = code;
            this.redirectUrl = url;
            return this;
        },
        cookie(name, value, options) {
            this.cookies[name] = { value, options };
            return this;
        },
        clearCookie(name, options) {
            this.clearedCookies[name] = { options };
            return this;
        }
    };
    return res;
};

describe("Google OAuth config validation", () => {
    let savedEnv;

    beforeEach(() => {
        savedEnv = snapshotEnv();
        resetGoogleOAuthClient();
    });

    afterEach(() => {
        restoreEnv(savedEnv);
        resetGoogleOAuthClient();
    });

    it("returns disabled cleanly when GOOGLE_AUTH_ENABLED is false even with missing vars", () => {
        process.env.GOOGLE_AUTH_ENABLED = "false";
        delete process.env.GOOGLE_CLIENT_ID;
        delete process.env.GOOGLE_CLIENT_SECRET;
        delete process.env.GOOGLE_REDIRECT_URI;

        assert.deepEqual(getGoogleOAuthConfig(), { enabled: false });
    });

    it("throws credential-free error when enabled with placeholder or missing values", () => {
        process.env.GOOGLE_AUTH_ENABLED = "true";
        process.env.GOOGLE_CLIENT_ID = "your_google_client_id_here";
        process.env.GOOGLE_CLIENT_SECRET = "super-secret-value-not-to-leak";
        process.env.GOOGLE_REDIRECT_URI = "http://127.0.0.1:5000/api/auth/google/callback";

        assert.throws(
            () => getGoogleOAuthConfig(),
            (err) => {
                assert.equal(err.code, "GOOGLE_OAUTH_CONFIG_INVALID");
                assert.ok(!err.message.includes("super-secret-value-not-to-leak"));
                return true;
            }
        );
    });

    it("allows 127.0.0.1 http redirect in development and rejects it in production", () => {
        process.env.NODE_ENV = "development";
        assert.equal(
            validateGoogleOAuthRedirectUri("http://127.0.0.1:5000/api/auth/google/callback"),
            null
        );

        process.env.NODE_ENV = "production";
        assert.match(
            validateGoogleOAuthRedirectUri("http://127.0.0.1:5000/api/auth/google/callback"),
            /https:\/\//i
        );
    });
});

describe("OAuth transaction service (Redis)", () => {
    it("blocks open redirect paths and allows safe relative paths", () => {
        assert.equal(sanitizeOAuthReturnPath("/dashboard"), "/dashboard");
        assert.equal(sanitizeOAuthReturnPath("/projects/123"), "/projects/123");
        assert.equal(sanitizeOAuthReturnPath("https://evil.example"), "/dashboard");
        assert.equal(sanitizeOAuthReturnPath("//evil.example"), "/dashboard");
        assert.equal(sanitizeOAuthReturnPath("/\\evil.example"), "/dashboard");
        assert.equal(sanitizeOAuthReturnPath("/api/auth/logout"), "/dashboard");
        assert.equal(sanitizeOAuthReturnPath("/ok\r\nLocation: evil"), "/dashboard");
    });

    it("creates, validates binding, consumes atomically, and prevents replay", async () => {
        const redis = createMockRedis();
        const tx = await createOAuthTransaction({
            returnPath: "/projects",
            redisClient: redis
        });

        assert.equal(tx.expiresIn, 300);
        const stateHash = crypto.createHash("sha256").update(tx.state).digest("hex");
        const storedKey = `${OAUTH_TX_NAMESPACE}${stateHash}`;
        assert.ok(redis.store.has(storedKey));

        // Wrong binding MUST fail WITHOUT deleting the victim's active transaction
        await assert.rejects(
            () =>
                consumeOAuthTransaction({
                    state: tx.state,
                    bindingToken: "wrong-browser-token",
                    redisClient: redis
                }),
            (err) => err.code === "OAUTH_BINDING_MISMATCH"
        );
        assert.ok(redis.store.has(storedKey));

        // Legitimate consumer succeeds once
        const consumed = await consumeOAuthTransaction({
            state: tx.state,
            bindingToken: tx.bindingToken,
            redisClient: redis
        });
        assert.equal(consumed.codeVerifier, tx.codeVerifier);
        assert.equal(consumed.nonce, tx.nonce);
        assert.equal(consumed.returnPath, "/projects");
        assert.ok(!redis.store.has(storedKey));

        // Replay rejected
        await assert.rejects(
            () =>
                consumeOAuthTransaction({
                    state: tx.state,
                    bindingToken: tx.bindingToken,
                    redisClient: redis
                }),
            (err) => err.code === "INVALID_OAUTH_STATE"
        );
    });

    it("fails closed with 503 when Redis is unavailable", async () => {
        const downRedis = {
            async ping() {
                throw new Error("ECONNREFUSED");
            }
        };

        await assert.rejects(
            () => createOAuthTransaction({ redisClient: downRedis }),
            (err) => err.status === 503 && err.code === "OAUTH_TEMPORARILY_UNAVAILABLE"
        );
    });

    it("configures browser-binding cookie with strict path and HttpOnly SameSite=Lax", () => {
        const opts = getGoogleOAuthBindingCookieOptions();
        assert.equal(opts.httpOnly, true);
        assert.equal(opts.sameSite, "lax");
        assert.equal(opts.path, GOOGLE_OAUTH_COOKIE_PATH);
        assert.equal(opts.maxAge, 300000);
    });
});

describe("Google auth service (PKCE & ID token verification)", () => {
    let savedEnv;

    beforeEach(() => {
        savedEnv = snapshotEnv();
        process.env.GOOGLE_AUTH_ENABLED = "true";
        process.env.GOOGLE_CLIENT_ID = "123456-abc.apps.googleusercontent.com";
        process.env.GOOGLE_CLIENT_SECRET = "test-secret-value";
        process.env.GOOGLE_REDIRECT_URI = "http://127.0.0.1:5000/api/auth/google/callback";
        process.env.NODE_ENV = "development";
    });

    afterEach(() => {
        restoreEnv(savedEnv);
    });

    it("builds authorization URL with openid email profile, PKCE S256, state, nonce, and online access", () => {
        const verifier = crypto.randomBytes(32).toString("base64url");
        let capturedArgs = null;
        const mockClient = {
            generateAuthUrl(args) {
                capturedArgs = args;
                return "https://accounts.google.com/o/oauth2/v2/auth?mock=1";
            }
        };

        const url = buildGoogleAuthorizationUrl({
            state: "state-123",
            nonce: "nonce-456",
            codeVerifier: verifier,
            oauthClient: mockClient
        });

        assert.ok(url.startsWith("https://accounts.google.com/"));
        assert.equal(capturedArgs.access_type, "online");
        assert.deepEqual(capturedArgs.scope, GOOGLE_OAUTH_SCOPES);
        assert.equal(capturedArgs.state, "state-123");
        assert.equal(capturedArgs.nonce, "nonce-456");
        assert.equal(capturedArgs.code_challenge_method, "S256");
        assert.equal(capturedArgs.code_challenge, createCodeChallengeS256(verifier));
        assert.equal(capturedArgs.include_granted_scopes, false);
    });

    it("accepts a valid verified ID token and rejects bad nonce or unverified email", async () => {
        const futureExp = Math.floor(Date.now() / 1000) + 600;
        const validPayload = {
            iss: "https://accounts.google.com",
            aud: process.env.GOOGLE_CLIENT_ID,
            exp: futureExp,
            nonce: "expected-nonce",
            sub: "google-sub-12345",
            email: "Alice@Example.com",
            email_verified: true,
            name: "Alice Doe",
            picture: "https://lh3.googleusercontent.com/avatar.png"
        };

        const makeClient = (payload) => ({
            async verifyIdToken() {
                return { getPayload: () => payload };
            }
        });

        const identity = await verifyGoogleIdToken({
            idToken: "mock-id-token",
            expectedNonce: "expected-nonce",
            oauthClient: makeClient(validPayload)
        });
        assert.equal(identity.sub, "google-sub-12345");
        assert.equal(identity.email, "alice@example.com");
        assert.equal(identity.emailVerified, true);

        await assert.rejects(
            () =>
                verifyGoogleIdToken({
                    idToken: "mock-id-token",
                    expectedNonce: "different-nonce",
                    oauthClient: makeClient(validPayload)
                }),
            (err) => err.code === "INVALID_GOOGLE_NONCE"
        );

        await assert.rejects(
            () =>
                verifyGoogleIdToken({
                    idToken: "mock-id-token",
                    expectedNonce: "expected-nonce",
                    oauthClient: makeClient({ ...validPayload, email_verified: false })
                }),
            (err) => err.code === "GOOGLE_EMAIL_NOT_VERIFIED"
        );
    });
});

describe("Google account resolution & session issuance", () => {
    let savedEnv;

    beforeEach(() => {
        savedEnv = snapshotEnv();
        process.env.JWT_ACCESS_SECRET = "a".repeat(64);
        process.env.NODE_ENV = "development";
    });

    afterEach(() => {
        restoreEnv(savedEnv);
    });

    const createFakeModels = (initialUsers = []) => {
        const users = [...initialUsers];
        const refreshTokens = [];
        let idCounter = users.length + 1;

        const wrapDoc = (doc) => ({
            ...doc,
            async save() {
                const idx = users.findIndex((u) => String(u._id) === String(doc._id));
                if (idx >= 0) users[idx] = { ...doc };
                return this;
            }
        });

        const UserModel = {
            users,
            findOne(query) {
                const find = () => {
                    const found = users.find((u) => {
                        if (query.googleId && u.googleId !== query.googleId) return false;
                        if (query.email && u.email !== query.email) return false;
                        return true;
                    });
                    return found ? wrapDoc({ ...found }) : null;
                };
                return {
                    select() {
                        return {
                            then(resolve, reject) {
                                return Promise.resolve(find()).then(resolve, reject);
                            },
                            lean() {
                                return Promise.resolve(find());
                            }
                        };
                    },
                    lean() {
                        return Promise.resolve(find());
                    }
                };
            },
            findById(id) {
                const find = () => {
                    const found = users.find((u) => String(u._id) === String(id));
                    return found ? wrapDoc({ ...found }) : null;
                };
                return {
                    select() {
                        return Promise.resolve(find());
                    },
                    lean() {
                        return Promise.resolve(find());
                    }
                };
            },
            async create(data) {
                const doc = { _id: `u${idCounter++}`, ...data };
                users.push(doc);
                return wrapDoc({ ...doc });
            }
        };

        const RefreshTokenModel = {
            tokens: refreshTokens,
            async create(data) {
                const doc = { _id: `rt${refreshTokens.length + 1}`, ...data };
                refreshTokens.push(doc);
                return doc;
            }
        };

        return { UserModel, RefreshTokenModel };
    };

    it("creates a new Google-only client user without passwordHash and issues DeployMind session", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels();
        const service = createAuthService({ UserModel, RefreshTokenModel });

        const result = await service.authenticateWithGoogleIdentity({
            sub: "sub-new-user",
            email: "newuser@example.com",
            emailVerified: true,
            name: "New User",
            picture: "https://lh3.googleusercontent.com/pic.png"
        });

        assert.ok(result.accessToken);
        assert.ok(result.rawRefreshToken);
        assert.equal(result.user.role, "client");
        assert.equal(UserModel.users.length, 1);
        assert.equal(UserModel.users[0].passwordHash, undefined);
        assert.deepEqual(UserModel.users[0].authProviders, ["google"]);
        assert.equal(RefreshTokenModel.tokens.length, 1);
    });

    it("authenticates an existing linked Google user without duplicating", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Existing Google",
                email: "g@example.com",
                googleId: "sub-existing",
                authProviders: ["google"],
                role: "admin",
                status: "active",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        const result = await service.authenticateWithGoogleIdentity({
            sub: "sub-existing",
            email: "g@example.com",
            emailVerified: true,
            name: "Existing Google"
        });

        assert.equal(result.user.id, "u1");
        assert.equal(result.user.role, "admin");
        assert.equal(UserModel.users.length, 1);
    });

    it("blocks automatic account linking when email matches an existing password user", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Password User",
                email: "pw@example.com",
                passwordHash: "$2b$12$existinghashvalue",
                authProviders: ["local"],
                role: "client",
                status: "active",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        await assert.rejects(
            () =>
                service.authenticateWithGoogleIdentity({
                    sub: "sub-attacker",
                    email: "pw@example.com",
                    emailVerified: true,
                    name: "Attacker"
                }),
            (err) => err.status === 409 && err.code === "GOOGLE_ACCOUNT_LINK_REQUIRED"
        );
        assert.equal(UserModel.users.length, 1);
        assert.equal(UserModel.users[0].googleId, undefined);
    });

    it("rejects suspended Google accounts and prevents password login on Google-only accounts", async () => {
        const { UserModel, RefreshTokenModel } = createFakeModels([
            {
                _id: "u1",
                name: "Suspended User",
                email: "sus@example.com",
                googleId: "sub-sus",
                authProviders: ["google"],
                role: "client",
                status: "suspended",
                tokenVersion: 0
            }
        ]);
        const service = createAuthService({ UserModel, RefreshTokenModel });

        await assert.rejects(
            () =>
                service.authenticateWithGoogleIdentity({
                    sub: "sub-sus",
                    email: "sus@example.com",
                    emailVerified: true
                }),
            (err) => err.status === 403 && err.code === "ACCOUNT_INACTIVE"
        );

        await assert.rejects(
            () =>
                service.loginUserAccount({
                    email: "sus@example.com",
                    password: "SomePassword123!"
                }),
            (err) => err.status === 401 && err.code === "INVALID_CREDENTIALS"
        );

        await assert.rejects(
            () =>
                service.changeUserPassword({
                    userId: "u1",
                    rawBody: {
                        currentPassword: "old",
                        newPassword: "NewStrongPassword123!",
                        confirmPassword: "NewStrongPassword123!"
                    }
                }).catch((e) => {
                    throw e;
                })
        );
    });
});

describe("Google OAuth controller start & callback", () => {
    let savedEnv;

    beforeEach(() => {
        savedEnv = snapshotEnv();
        process.env.CLIENT_URL = "http://127.0.0.1:5173";
        process.env.NODE_ENV = "development";
    });

    afterEach(() => {
        restoreEnv(savedEnv);
    });

    it("sets binding cookie on start and redirects to Google", async () => {
        const controller = createAuthController(
            {},
            {
                isGoogleAuthEnabled: () => true,
                getGoogleOAuthConfig: () => ({ enabled: true }),
                oauthTransactionService: {
                    ensureOAuthRedisAvailable: async () => true,
                    createOAuthTransaction: async () => ({
                        state: "st-1",
                        bindingToken: "bt-1",
                        codeVerifier: "cv-1",
                        nonce: "nc-1",
                        returnPath: "/projects"
                    }),
                    consumeOAuthTransaction: async () => ({})
                },
                googleAuthService: {
                    buildGoogleAuthorizationUrl: () =>
                        "https://accounts.google.com/o/oauth2/v2/auth?state=st-1"
                }
            }
        );

        const req = {
            query: { returnTo: "/projects" },
            get: () => "text/html"
        };
        const res = createMockResponse();

        await controller.startGoogleOAuth(req, res);

        assert.equal(res.statusCode, 302);
        assert.equal(res.redirectUrl, "https://accounts.google.com/o/oauth2/v2/auth?state=st-1");
        assert.equal(res.cookies[GOOGLE_OAUTH_BINDING_COOKIE_NAME].value, "bt-1");
        assert.equal(res.cookies[GOOGLE_OAUTH_BINDING_COOKIE_NAME].options.httpOnly, true);
    });

    it("sets deploymind_refresh_token cookie and redirects to callback route without tokens in URL", async () => {
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const controller = createAuthController(
            {
                authenticateWithGoogleIdentity: async () => ({
                    accessToken: "secret-access-token",
                    rawRefreshToken: "secret-refresh-token",
                    expiresAt,
                    user: { id: "u1", name: "Alice", email: "alice@example.com", role: "client" }
                })
            },
            {
                isGoogleAuthEnabled: () => true,
                getGoogleOAuthConfig: () => ({ enabled: true }),
                oauthTransactionService: {
                    ensureOAuthRedisAvailable: async () => true,
                    createOAuthTransaction: async () => ({}),
                    consumeOAuthTransaction: async () => ({
                        codeVerifier: "cv-1",
                        nonce: "nc-1",
                        returnPath: "/dashboard"
                    })
                },
                googleAuthService: {
                    exchangeAuthorizationCode: async () => ({ idToken: "id-tok" }),
                    verifyGoogleIdToken: async () => ({
                        sub: "sub-1",
                        email: "alice@example.com",
                        emailVerified: true,
                        name: "Alice"
                    })
                }
            }
        );

        const req = {
            query: { state: "st-1", code: "code-1" },
            cookies: { [GOOGLE_OAUTH_BINDING_COOKIE_NAME]: "bt-1" },
            get: () => "test-agent",
            ip: "127.0.0.1"
        };
        const res = createMockResponse();

        await controller.handleGoogleOAuthCallback(req, res);

        assert.equal(res.statusCode, 302);
        assert.equal(res.redirectUrl, "http://127.0.0.1:5173/auth/google/callback?returnTo=%2Fdashboard");
        assert.ok(!res.redirectUrl.includes("secret-access-token"));
        assert.ok(!res.redirectUrl.includes("secret-refresh-token"));
        assert.ok(!res.redirectUrl.includes("alice@example.com"));
        assert.equal(res.cookies[REFRESH_COOKIE_NAME].value, "secret-refresh-token");
        assert.equal(res.cookies[REFRESH_COOKIE_NAME].options.httpOnly, true);
        assert.ok(res.clearedCookies[GOOGLE_OAUTH_BINDING_COOKIE_NAME]);
    });

    it("redirects to login with safe oauthError on user cancellation and account-link conflict", async () => {
        const controller = createAuthController(
            {
                authenticateWithGoogleIdentity: async () => {
                    const err = new Error("conflict");
                    err.code = "GOOGLE_ACCOUNT_LINK_REQUIRED";
                    err.status = 409;
                    throw err;
                }
            },
            {
                isGoogleAuthEnabled: () => true,
                getGoogleOAuthConfig: () => ({ enabled: true }),
                oauthTransactionService: {
                    consumeOAuthTransaction: async () => ({
                        codeVerifier: "cv-1",
                        nonce: "nc-1",
                        returnPath: "/dashboard"
                    })
                },
                googleAuthService: {
                    exchangeAuthorizationCode: async () => ({ idToken: "id-tok" }),
                    verifyGoogleIdToken: async () => ({
                        sub: "sub-1",
                        email: "pw@example.com",
                        emailVerified: true
                    })
                }
            }
        );

        const cancelRes = createMockResponse();
        await controller.handleGoogleOAuthCallback(
            { query: { error: "access_denied" }, cookies: {}, get: () => "" },
            cancelRes
        );
        assert.equal(
            cancelRes.redirectUrl,
            "http://127.0.0.1:5173/login?oauthError=GOOGLE_OAUTH_CANCELLED"
        );

        const linkRes = createMockResponse();
        await controller.handleGoogleOAuthCallback(
            {
                query: { state: "st-1", code: "code-1" },
                cookies: { [GOOGLE_OAUTH_BINDING_COOKIE_NAME]: "bt-1" },
                get: () => "",
                ip: "127.0.0.1"
            },
            linkRes
        );
        assert.equal(
            linkRes.redirectUrl,
            "http://127.0.0.1:5173/login?oauthError=GOOGLE_ACCOUNT_LINK_REQUIRED"
        );
    });
});

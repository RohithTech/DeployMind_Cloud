import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";

import app from "../server.js";
import {
    GitHubServiceError,
    testConnection,
    listRepositories,
    getRepository,
    createRepository,
    createRetryToken,
    verifyRetryToken,
    prepareRepositoryForUpload,
    uploadFilesToRepository
} from "../services/github.service.js";
import { cleanupPaths, ensureTempDirectories, EXTRACTED_DIR, UPLOADS_DIR } from "../utils/cleanup.js";
import { buildZipBuffer, makeFile, createInMemoryAuthAndProjectMocks } from "./testHelpers.js";

const makeJsonResponse = (status, data, headers = {}) => new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
});

const startLocalServer = async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve) => server.close(resolve))
    };
};

const sendLocalHttpRequest = (baseUrl, pathName, { method = "GET", headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
        const target = new URL(pathName, baseUrl);
        const req = http.request(
            {
                hostname: target.hostname,
                port: target.port,
                path: target.pathname + target.search,
                method,
                headers
            },
            (res) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    let json = null;
                    try {
                        json = text ? JSON.parse(text) : null;
                    } catch {
                        json = null;
                    }
                    resolve({ status: res.statusCode, text, json });
                });
            }
        );
        req.on("error", reject);
        if (body) req.write(body);
        req.end();
    });

const buildMultipartPayload = (fields = {}, fileField = null) => {
    const boundary = `----DeployMindGhBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
    const parts = [];
    for (const [key, value] of Object.entries(fields)) {
        parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`, "utf8"));
    }
    if (fileField) {
        parts.push(Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${fileField.fieldName}"; filename="${fileField.filename}"\r\nContent-Type: application/zip\r\n\r\n`,
            "utf8"
        ));
        parts.push(fileField.buffer);
        parts.push(Buffer.from("\r\n", "utf8"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
    const body = Buffer.concat(parts);
    return {
        body,
        headers: {
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
            "Content-Length": String(body.length)
        }
    };
};

const withGitHubEnvAndFetch = async (envPatch, fetchImpl, fn) => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.GITHUB_TOKEN = "ghp_mocktokenforgithubtests12345678";
    process.env.GITHUB_ORG = "deploymind-test-org";
    for (const [k, v] of Object.entries(envPatch)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    if (fetchImpl) {
        globalThis.fetch = fetchImpl;
    }
    try {
        await fn();
    } finally {
        globalThis.fetch = origFetch;
        for (const k of Object.keys(process.env)) {
            if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
    }
};

test("github.service: config, connection test (classic & fine-grained), pagination, and error mapping", async () => {
    await withGitHubEnvAndFetch({ GITHUB_TOKEN: "" }, null, async () => {
        await assert.rejects(
            () => testConnection(),
            (err) => err instanceof GitHubServiceError && err.code === "MISSING_CONFIGURATION"
        );
    });

    // Classic PAT + missing projects repo
    await withGitHubEnvAndFetch(
        {},
        async (url) => {
            const pathName = new URL(String(url)).pathname;
            if (pathName === "/user") {
                return makeJsonResponse(200, { login: "bot-user" }, {
                    "x-oauth-scopes": "repo, read:org",
                    "x-ratelimit-limit": "5000",
                    "x-ratelimit-remaining": "4999"
                });
            }
            if (pathName === "/orgs/deploymind-test-org") {
                return makeJsonResponse(200, { login: "deploymind-test-org", name: "DeployMind Org", html_url: "https://github.com/deploymind-test-org" });
            }
            if (pathName === "/repos/deploymind-test-org/projects") {
                return makeJsonResponse(404, { message: "Not Found" });
            }
            throw new Error(`Unexpected URL: ${url}`);
        },
        async () => {
            const res = await testConnection();
            assert.equal(res.authenticatedUser, "bot-user");
            assert.equal(res.permissions.tokenType, "classic");
            assert.equal(res.permissions.canCreatePrivateRepos, true);
            assert.equal(res.projectsRepository.accessible, false);
        }
    );

    // Fine-grained PAT + accessible projects repo
    await withGitHubEnvAndFetch(
        {},
        async (url) => {
            const pathName = new URL(String(url)).pathname;
            if (pathName === "/user") return makeJsonResponse(200, { login: "fg-user" });
            if (pathName === "/orgs/deploymind-test-org") return makeJsonResponse(200, { login: "deploymind-test-org", html_url: "https://github.com/deploymind-test-org" });
            if (pathName === "/repos/deploymind-test-org/projects") {
                return makeJsonResponse(200, { id: 1, name: "projects", full_name: "deploymind-test-org/projects", html_url: "https://github.com/deploymind-test-org/projects", default_branch: "main", private: true, permissions: { admin: true } });
            }
            throw new Error(`Unexpected URL: ${url}`);
        },
        async () => {
            const res = await testConnection();
            assert.equal(res.permissions.tokenType, "fine-grained");
            assert.equal(res.permissions.projectsRepoAdmin, true);
            assert.equal(res.projectsRepository.accessible, true);
        }
    );

    // Multi-page listRepositories
    await withGitHubEnvAndFetch(
        {},
        async (url) => {
            const u = new URL(String(url));
            const page = u.searchParams.get("page");
            if (page === "1") {
                return makeJsonResponse(
                    200,
                    [{ id: 1, name: "r1", full_name: "deploymind-test-org/r1", default_branch: "main", private: true }],
                    { link: '<https://api.github.com/orgs/deploymind-test-org/repos?page=2>; rel="next"' }
                );
            }
            return makeJsonResponse(200, [{ id: 2, name: "r2", full_name: "deploymind-test-org/r2", default_branch: "main", private: false }]);
        },
        async () => {
            const listed = await listRepositories();
            assert.equal(listed.count, 2);
            assert.deepEqual(listed.repositories.map((r) => r.name), ["r1", "r2"]);
        }
    );

    // Error classification: 401, 403 rate-limit, 403 perms, 422, network, timeout
    await withGitHubEnvAndFetch({}, async () => makeJsonResponse(401, { message: "Bad credentials" }), async () => {
        await assert.rejects(() => getRepository("any"), (e) => e.code === "INVALID_TOKEN");
    });
    await withGitHubEnvAndFetch(
        {},
        async () => makeJsonResponse(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" }),
        async () => {
            await assert.rejects(() => getRepository("any"), (e) => e.code === "RATE_LIMIT_EXCEEDED" && e.status === 429);
        }
    );
    await withGitHubEnvAndFetch({}, async () => makeJsonResponse(403, { message: "Forbidden" }), async () => {
        await assert.rejects(() => getRepository("any"), (e) => e.code === "INSUFFICIENT_PERMISSIONS");
    });
    await withGitHubEnvAndFetch({}, async () => makeJsonResponse(422, { message: "Validation Failed", errors: [{ message: "invalid name" }] }), async () => {
        await assert.rejects(() => createRepository("bad"), (e) => e.code === "VALIDATION_ERROR");
    });
    await withGitHubEnvAndFetch(
        {},
        async () => {
            const err = new Error("timeout");
            err.name = "TimeoutError";
            throw err;
        },
        async () => {
            await assert.rejects(() => getRepository("any"), (e) => e.code === "TIMEOUT_ERROR");
        }
    );
    await withGitHubEnvAndFetch(
        {},
        async () => {
            const err = new Error("network");
            err.cause = { code: "ECONNRESET" };
            throw err;
        },
        async () => {
            await assert.rejects(() => getRepository("any"), (e) => e.code === "NETWORK_ERROR");
        }
    );
});

test("github.service: idempotent createRepository, retryToken verification, reuse, and empty-repo bootstrap", async () => {
    // createRepository: already exists + race condition duplicate
    await withGitHubEnvAndFetch(
        {},
        async (url, init = {}) => {
            const method = (init.method || "GET").toUpperCase();
            if (method === "GET") {
                return makeJsonResponse(200, { id: 10, name: "existing-repo", full_name: "deploymind-test-org/existing-repo", default_branch: "main", private: true });
            }
            return makeJsonResponse(422, { message: "Validation Failed", errors: [{ message: "name already exists on this account" }] });
        },
        async () => {
            const res = await createRepository("existing-repo");
            assert.equal(res.created, false);
            assert.equal(res.creationStatus, "already_exists");
        }
    );

    let raceStage = 0;
    await withGitHubEnvAndFetch(
        {},
        async (url, init = {}) => {
            const method = (init.method || "GET").toUpperCase();
            if (method === "GET") {
                raceStage += 1;
                if (raceStage === 1) return makeJsonResponse(404, { message: "Not Found" });
                return makeJsonResponse(200, { id: 11, name: "race-repo", full_name: "deploymind-test-org/race-repo", default_branch: "main", private: false });
            }
            return makeJsonResponse(422, { message: "Validation Failed", errors: [{ message: "name already exists" }] });
        },
        async () => {
            const res = await createRepository("race-repo", { visibility: "public" });
            assert.equal(res.created, false);
            assert.equal(res.repositoryId, 11);
        }
    );

    // retryToken validation & prepareRepositoryForUpload
    await withGitHubEnvAndFetch(
        {},
        async () => makeJsonResponse(200, { id: 55, name: "demo-app", full_name: "deploymind-test-org/demo-app", default_branch: "main", private: true }),
        async () => {
            assert.throws(() => verifyRetryToken("bad-token", "demo-app"), (e) => e.code === "INVALID_RETRY_TOKEN");
            assert.throws(() => verifyRetryToken("abc.def", "demo-app"), (e) => e.code === "INVALID_RETRY_TOKEN");

            const validToken = createRetryToken({
                org: "deploymind-test-org",
                name: "demo-app",
                repositoryId: 55,
                issuedAt: Date.now()
            });
            const verified = verifyRetryToken(validToken, "demo-app");
            assert.equal(verified.repositoryId, 55);

            const expiredToken = createRetryToken({
                org: "deploymind-test-org",
                name: "demo-app",
                repositoryId: 55,
                issuedAt: Date.now() - (25 * 60 * 60 * 1000)
            });
            assert.throws(() => verifyRetryToken(expiredToken, "demo-app"), (e) => e.code === "INVALID_RETRY_TOKEN");

            // Reject existing repo without retryToken
            await assert.rejects(() => prepareRepositoryForUpload("demo-app"), (e) => e.code === "REPOSITORY_ALREADY_EXISTS");

            // Reuse with matching retryToken
            const reused = await prepareRepositoryForUpload("demo-app", "private", validToken);
            assert.equal(reused.created, false);
            assert.equal(reused.creationStatus, "reused");

            // Mismatch repositoryId
            const wrongIdToken = createRetryToken({
                org: "deploymind-test-org",
                name: "demo-app",
                repositoryId: 999,
                issuedAt: Date.now()
            });
            await assert.rejects(
                () => prepareRepositoryForUpload("demo-app", "private", wrongIdToken),
                (e) => e.code === "RETRY_OWNERSHIP_MISMATCH"
            );
        }
    );

    // Retry repo deleted (404) -> RETRY_REPOSITORY_NOT_FOUND
    await withGitHubEnvAndFetch(
        {},
        async () => makeJsonResponse(404, { message: "Not Found" }),
        async () => {
            const token = createRetryToken({
                org: "deploymind-test-org",
                name: "gone-repo",
                repositoryId: 77,
                issuedAt: Date.now()
            });
            await assert.rejects(
                () => prepareRepositoryForUpload("gone-repo", "private", token),
                (e) => e.code === "RETRY_REPOSITORY_NOT_FOUND"
            );
        }
    );

    // Empty-repo Contents API bootstrap (single file + multi-file batched blobs >5)
    await withGitHubEnvAndFetch(
        {},
        async (url, init = {}) => {
            const pathname = new URL(String(url)).pathname;
            const method = (init.method || "GET").toUpperCase();
            if (pathname.includes("/git/ref/heads/")) return makeJsonResponse(409, { message: "Git Repository is empty." });
            if (pathname.includes("/contents/") && method === "PUT") {
                return makeJsonResponse(201, { commit: { sha: "bootcommit1", tree: { sha: "boottree1" } } });
            }
            if (pathname.endsWith("/git/blobs") && method === "POST") {
                return makeJsonResponse(201, { sha: "blobsha" });
            }
            if (pathname.endsWith("/git/trees") && method === "POST") {
                return makeJsonResponse(201, { sha: "treesha" });
            }
            if (pathname.endsWith("/git/commits") && method === "POST") {
                return makeJsonResponse(201, { sha: "commitsha2" });
            }
            if (pathname.includes("/git/refs/heads/") && method === "PATCH") {
                return makeJsonResponse(200, { object: { sha: "commitsha2" } });
            }
            throw new Error(`Unexpected call: ${method} ${pathname}`);
        },
        async () => {
            const single = await uploadFilesToRepository("empty-repo", [makeFile("index.html", "<h1>1</h1>")]);
            assert.equal(single.commitSha, "bootcommit1");
            assert.equal(single.uploadedFilesCount, 1);

            const sevenFiles = Array.from({ length: 7 }, (_, i) => makeFile(`src/f${i}.js`, `export const x${i} = ${i};`));
            const multi = await uploadFilesToRepository("empty-repo", sevenFiles);
            assert.equal(multi.commitSha, "commitsha2");
            assert.equal(multi.uploadedFilesCount, 7);
        }
    );
});

test("HTTP integration: /api/github/* routes and POST /api/projects/upload (success + partial failure retry)", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createAdmin: true, createClient: true });
    const server = await startLocalServer();
    try {
        const repos = new Map();
        repos.set("projects", { id: 1, name: "projects", full_name: "deploymind-test-org/projects", default_branch: "main", private: true, html_url: "https://github.com/deploymind-test-org/projects" });
        let failBlobUpload = false;

        await withGitHubEnvAndFetch(
            {},
            async (url, init = {}) => {
                const pathname = new URL(String(url)).pathname;
                const method = (init.method || "GET").toUpperCase();

                if (pathname === "/user") return makeJsonResponse(200, { login: "gh-tester" }, { "x-oauth-scopes": "repo" });
                if (pathname === "/orgs/deploymind-test-org") return makeJsonResponse(200, { login: "deploymind-test-org", html_url: "https://github.com/deploymind-test-org" });
                if (pathname === "/orgs/deploymind-test-org/repos" && method === "GET") {
                    return makeJsonResponse(200, [...repos.values()]);
                }
                if (pathname === "/orgs/deploymind-test-org/repos" && method === "POST") {
                    const body = JSON.parse(init.body);
                    const created = {
                        id: 500 + repos.size,
                        name: body.name,
                        full_name: `deploymind-test-org/${body.name}`,
                        owner: { login: "deploymind-test-org" },
                        html_url: `https://github.com/deploymind-test-org/${body.name}`,
                        clone_url: `https://github.com/deploymind-test-org/${body.name}.git`,
                        default_branch: "main",
                        private: Boolean(body.private),
                        visibility: body.private ? "private" : "public"
                    };
                    repos.set(body.name, created);
                    return makeJsonResponse(201, created);
                }
                const singleRepoMatch = pathname.match(/^\/repos\/deploymind-test-org\/([^/]+)$/);
                if (singleRepoMatch && method === "GET") {
                    const r = repos.get(decodeURIComponent(singleRepoMatch[1]));
                    return r ? makeJsonResponse(200, r) : makeJsonResponse(404, { message: "Not Found" });
                }
                if (/\/git\/ref\/heads\/.+/.test(pathname) && method === "GET") return makeJsonResponse(200, { object: { sha: "base1" } });
                if (/\/git\/commits\/.+/.test(pathname) && method === "GET") return makeJsonResponse(200, { tree: { sha: "tree0" } });
                if (pathname.endsWith("/git/blobs") && method === "POST") {
                    if (failBlobUpload) return makeJsonResponse(500, { message: "GitHub blob API error" });
                    return makeJsonResponse(201, { sha: "blob1" });
                }
                if (pathname.endsWith("/git/trees") && method === "POST") return makeJsonResponse(201, { sha: "tree1" });
                if (pathname.endsWith("/git/commits") && method === "POST") return makeJsonResponse(201, { sha: "commit1" });
                if (/\/git\/refs\/heads\/.+/.test(pathname) && method === "PATCH") return makeJsonResponse(200, { object: { sha: "commit1" } });
                throw new Error(`Unexpected GH mock: ${method} ${pathname}`);
            },
            async () => {
                // /api/github/* endpoints (admin-only diagnostics + scoped user access)
                const ghTest = await sendLocalHttpRequest(server.baseUrl, "/api/github/test", {
                    headers: auth.admin.authHeader
                });
                assert.equal(ghTest.status, 200);
                assert.equal(ghTest.json.authenticatedUser, "gh-tester");

                const ghRepos = await sendLocalHttpRequest(server.baseUrl, "/api/github/repos", {
                    headers: auth.admin.authHeader
                });
                assert.equal(ghRepos.status, 200);
                assert.equal(ghRepos.json.count, 1);

                const ghReposClient = await sendLocalHttpRequest(server.baseUrl, "/api/github/repos", {
                    headers: auth.client.authHeader
                });
                assert.equal(ghReposClient.status, 200);
                assert.equal(ghReposClient.json.count, 0);

                const ghProjects = await sendLocalHttpRequest(server.baseUrl, "/api/github/repos/projects", {
                    headers: auth.admin.authHeader
                });
                assert.equal(ghProjects.status, 200);
                assert.equal(ghProjects.json.name, "projects");

                const ghMissing = await sendLocalHttpRequest(server.baseUrl, "/api/github/repos/nonexistent-repo", {
                    headers: auth.admin.authHeader
                });
                assert.equal(ghMissing.status, 404);

                const ghBadName = await sendLocalHttpRequest(server.baseUrl, "/api/github/repos/bad.git", {
                    headers: auth.client.authHeader
                });
                assert.equal(ghBadName.status, 400);
                assert.equal(ghBadName.json.code, "INVALID_REPOSITORY_NAME");

                const createPayload1 = JSON.stringify({ name: "my-gh-repo" });
                const ghCreate1 = await sendLocalHttpRequest(server.baseUrl, "/api/github/create-repo", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(createPayload1)) },
                    body: createPayload1
                });
                assert.equal(ghCreate1.status, 201);
                assert.equal(ghCreate1.json.created, true);
                assert.ok(ghCreate1.json.projectId);

                const ghCreate2 = await sendLocalHttpRequest(server.baseUrl, "/api/github/create-repo", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(createPayload1)) },
                    body: createPayload1
                });
                assert.equal(ghCreate2.status, 200);
                assert.equal(ghCreate2.json.created, false);

                const badCreate = JSON.stringify({ name: ".." });
                const ghCreateBad = await sendLocalHttpRequest(server.baseUrl, "/api/github/create-repo", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(badCreate)) },
                    body: badCreate
                });
                assert.equal(ghCreateBad.status, 400);

                // /api/projects/upload validation errors
                const missingFileForm = buildMultipartPayload({ name: "proj-a" });
                const noFileRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...missingFileForm.headers },
                    body: missingFileForm.body
                });
                assert.equal(noFileRes.status, 400);
                assert.equal(noFileRes.json.code, "MISSING_ZIP_FILE");

                const zipBuf = buildZipBuffer([
                    { name: "index.html", content: "<h1>Upload</h1>" },
                    { name: "app.js", content: "console.log(1);" }
                ]);

                const badRepoForm = buildMultipartPayload(
                    { name: "bad.git" },
                    { fieldName: "file", filename: "app.zip", buffer: zipBuf }
                );
                const badRepoRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...badRepoForm.headers },
                    body: badRepoForm.body
                });
                assert.equal(badRepoRes.status, 400);
                assert.equal(badRepoRes.json.code, "INVALID_REPOSITORY_NAME");

                // /api/projects/upload partial failure -> preserves repo & issues retryToken
                failBlobUpload = true;
                const partialForm = buildMultipartPayload(
                    { name: "partial-upload-app", visibility: "public" },
                    { fieldName: "file", filename: "app.zip", buffer: zipBuf }
                );
                const partialRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...partialForm.headers },
                    body: partialForm.body
                });
                assert.equal(partialRes.status, 500);
                assert.equal(partialRes.json.repositoryPreserved, true);
                assert.ok(partialRes.json.projectId);
                assert.ok(partialRes.json.retryToken);

                // Retry with retryToken succeeds & returns 200 (reused)
                failBlobUpload = false;
                const retryForm = buildMultipartPayload(
                    { name: "partial-upload-app", retryToken: partialRes.json.retryToken },
                    { fieldName: "file", filename: "app.zip", buffer: zipBuf }
                );
                const retryRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...retryForm.headers },
                    body: retryForm.body
                });
                assert.equal(retryRes.status, 200);
                assert.equal(retryRes.json.repositoryCreationStatus, "reused");
                assert.equal(retryRes.json.projectId, partialRes.json.projectId);
                assert.equal(retryRes.json.commitSha, "commit1");

                // Happy path brand new upload -> 201
                const okForm = buildMultipartPayload(
                    { name: "fresh-upload-app" },
                    { fieldName: "file", filename: "app.zip", buffer: zipBuf }
                );
                const okRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...okForm.headers },
                    body: okForm.body
                });
                assert.equal(okRes.status, 201);
                assert.equal(okRes.json.repositoryCreationStatus, "created");
                assert.ok(okRes.json.projectId);

                // Verify cleanupPaths removes temp directories cleanly
                await ensureTempDirectories();
                const tmpUp = `${UPLOADS_DIR}/test-clean-uuid`;
                const tmpEx = `${EXTRACTED_DIR}/test-clean-uuid`;
                await fs.mkdir(tmpUp, { recursive: true });
                await fs.mkdir(tmpEx, { recursive: true });
                await cleanupPaths(tmpUp, tmpEx);
                await assert.rejects(() => fs.access(tmpUp), { code: "ENOENT" });
                await assert.rejects(() => fs.access(tmpEx), { code: "ENOENT" });
            }
        );
    } finally {
        await server.close();
        auth.restore();
    }
});

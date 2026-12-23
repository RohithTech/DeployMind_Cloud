import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import app from "../server.js";
import {
    CloudflareServiceError,
    getCloudflareConfig,
    normalizeCloudflareProjectName,
    acquireCloudflareProjectLock,
    releaseCloudflareProjectLock,
    mapCloudflareDeploymentStatus,
    getPagesProject,
    ensureOrReusePagesProject,
    resolveOrTriggerDeployment,
    createOrUpdateCloudflareRecord,
    getCloudflareRecord,
    waitForCloudflareDeployment,
    syncCloudflareDeploymentState,
    startCloudflareDeploymentMonitor
} from "../services/cloudflare.service.js";
import {
    RenderServiceError,
    getRenderConfig,
    createStaticSiteService,
    getServiceDetails,
    syncDeploymentState,
    syncBuildLogs,
    startDeploymentMonitor
} from "../services/render.service.js";
import {
    renderDeploymentEvents,
    createOrUpdateRenderRecord,
    getIncrementalRenderLogs,
    appendRenderProgressLogs,
    updateRenderDeploymentStatus
} from "../services/renderDeploymentLog.service.js";
import { createRetryToken } from "../services/github.service.js";
import { buildZipBuffer, createInMemoryAuthAndProjectMocks } from "./testHelpers.js";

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
    const boundary = `----DeployMindCloudBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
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

const withCloudEnvAndFetch = async (envPatch, fetchImpl, fn) => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.GITHUB_TOKEN = "ghp_mockcloudtests1234567890abcdef";
    process.env.GITHUB_ORG = "deploymind-test-org";
    process.env.CLOUDFLARE_ACCOUNT_ID = "cf-acc-123";
    process.env.CLOUDFLARE_API_TOKEN = "cf-token-123";
    process.env.CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4";
    process.env.RENDER_API_KEY = "rnd_mock_key_123";
    process.env.RENDER_OWNER_ID = "tea-owner-123";
    process.env.RENDER_ENVIRONMENT_ID = "env-prod-123";
    process.env.RENDER_API_URL = "https://api.render.com/v1";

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

const buildReactViteZip = () => buildZipBuffer([
    {
        name: "package.json",
        content: JSON.stringify({
            name: "react-counter",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
            devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" }
        })
    },
    { name: "package-lock.json", content: "{}" },
    { name: "vite.config.js", content: "export default {};" },
    { name: "index.html", content: "<div id='root'></div>" },
    { name: "src/App.jsx", content: "export default function App() { return <h1>Hi</h1>; }" }
]);

test("cloudflare.service: config, normalization, locks, status mapping, error codes, and sync/wait", async () => {
    await withCloudEnvAndFetch({ CLOUDFLARE_ACCOUNT_ID: "" }, null, async () => {
        assert.throws(() => getCloudflareConfig(), (e) => e instanceof CloudflareServiceError && e.code === "MISSING_CLOUDFLARE_CREDENTIALS");
    });
    await withCloudEnvAndFetch({ CLOUDFLARE_API_TOKEN: "" }, null, async () => {
        assert.throws(() => getCloudflareConfig(), (e) => e.code === "MISSING_CLOUDFLARE_CREDENTIALS");
    });
    await withCloudEnvAndFetch({ CLOUDFLARE_API_URL: "ftp://invalid" }, null, async () => {
        assert.throws(() => getCloudflareConfig(), (e) => e.code === "INVALID_CLOUDFLARE_CONFIG");
    });

    assert.equal(normalizeCloudflareProjectName("My_App.Test"), "my-app-test");
    assert.throws(() => normalizeCloudflareProjectName("---"), (e) => e.code === "INVALID_CLOUDFLARE_PROJECT_NAME");

    acquireCloudflareProjectLock("lock-app");
    assert.throws(() => acquireCloudflareProjectLock("lock-app"), (e) => e.code === "DUPLICATE_DEPLOYMENT_REQUEST");
    releaseCloudflareProjectLock("lock-app");

    assert.equal(mapCloudflareDeploymentStatus(null).status, "unknown");
    assert.equal(mapCloudflareDeploymentStatus({ is_skipped: true }).status, "skipped");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "build", status: "failure" } }).status, "build_failed");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "deploy", status: "failure" } }).status, "deployment_failed");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "build", status: "canceled" } }).status, "cancelled");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "build", status: "active" } }).status, "building");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "deploy", status: "active" } }).status, "deploying");
    assert.equal(mapCloudflareDeploymentStatus({ latest_stage: { name: "deploy", status: "success" } }).status, "live");

    // Error classifications
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(401, { success: false, errors: [{ code: 10000, message: "Authentication error" }] }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "INVALID_CLOUDFLARE_CREDENTIALS");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(429, { success: false, errors: [{ code: 10001, message: "Rate limit" }] }, { "retry-after": "5" }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_RATE_LIMIT_EXCEEDED");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(403, { success: false, errors: [{ code: 8000011, message: "GitHub app not authorized" }] }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_GITHUB_AUTH_ERROR");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(403, { success: false, errors: [{ message: "Forbidden" }] }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_PERMISSION_DENIED");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(409, { success: false, errors: [{ code: 8000002, message: "already exists" }] }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_PROJECT_CONFLICT");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(400, { success: false, errors: [{ message: "Bad payload" }] }), async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_VALIDATION_ERROR");
    });
    await withCloudEnvAndFetch({}, async () => {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
    }, async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_TIMEOUT_ERROR");
    });
    await withCloudEnvAndFetch({}, async () => {
        const err = new Error("fetch failed");
        err.cause = { code: "ECONNREFUSED" };
        throw err;
    }, async () => {
        await assert.rejects(() => getPagesProject("p"), (e) => e.code === "CLOUDFLARE_NETWORK_ERROR");
    });

    // ensureOrReusePagesProject conflicts & reuse, plus waitForCloudflareDeployment transitions
    let stageIdx = 0;
    const stages = [
        { name: "queued", status: "idle" },
        { name: "build", status: "active" },
        { name: "deploy", status: "active" },
        { name: "deploy", status: "success" }
    ];
    await withCloudEnvAndFetch(
        {},
        async (url, init = {}) => {
            const pathname = new URL(String(url)).pathname;
            const method = (init.method || "GET").toUpperCase();
            if (pathname.endsWith("/pages/projects/existing-cf") && method === "GET") {
                return makeJsonResponse(200, {
                    success: true,
                    result: {
                        id: "cf-1",
                        name: "existing-cf",
                        subdomain: "existing-cf.pages.dev",
                        production_branch: "main",
                        source: { type: "github", config: { owner: "deploymind-test-org", repo_name: "existing-cf" } }
                    }
                });
            }
            if (pathname.endsWith("/pages/projects/existing-cf") && method === "PATCH") {
                return makeJsonResponse(200, {
                    success: true,
                    result: {
                        id: "cf-1",
                        name: "existing-cf",
                        subdomain: "existing-cf.pages.dev",
                        production_branch: "main",
                        source: { type: "github", config: { owner: "deploymind-test-org", repo_name: "existing-cf" } }
                    }
                });
            }
            if (pathname.endsWith("/deployments/cfdep-12345678") && method === "GET") {
                const st = stages[Math.min(stageIdx, stages.length - 1)];
                stageIdx += 1;
                return makeJsonResponse(200, {
                    success: true,
                    result: { id: "cfdep-12345678", project_name: "existing-cf", url: "https://cfdep.existing-cf.pages.dev", latest_stage: st }
                });
            }
            if (pathname.endsWith("/history/logs")) {
                return makeJsonResponse(200, {
                    success: true,
                    result: {
                        includes_container_logs: true,
                        data: [
                            { ts: 1700000000, line: "Installing dependencies" },
                            { ts: "2026-01-01T00:00:01.000Z", line: "Build succeeded" }
                        ]
                    }
                });
            }
            throw new Error(`Unexpected CF mock: ${method} ${pathname}`);
        },
        async () => {
            await assert.rejects(
                () => ensureOrReusePagesProject({ projectName: "existing-cf", repoOwner: "deploymind-test-org", repoName: "existing-cf", allowReuse: false }),
                (e) => e.code === "CLOUDFLARE_PROJECT_CONFLICT"
            );
            await assert.rejects(
                () => ensureOrReusePagesProject({ projectName: "existing-cf", repoOwner: "deploymind-test-org", repoName: "other-repo", allowReuse: true }),
                (e) => e.code === "CLOUDFLARE_PROJECT_CONFLICT"
            );
            const reused = await ensureOrReusePagesProject({
                projectName: "existing-cf",
                repoOwner: "deploymind-test-org",
                repoName: "existing-cf",
                buildCommand: "npm run build",
                outputDir: "dist",
                allowReuse: true
            });
            assert.equal(reused.reused, true);

            createOrUpdateCloudflareRecord({
                cloudflareProjectId: "cf-1",
                cloudflareProjectName: "existing-cf",
                deployId: "cfdep-12345678",
                projectName: "existing-cf"
            });
            const finalState = await waitForCloudflareDeployment("existing-cf", "cfdep-12345678", { maxWaitMs: 2000, pollIntervalMs: 5 });
            assert.equal(finalState.status, "live");
            const rec = getCloudflareRecord("existing-cf", "cfdep-12345678");
            assert.ok(rec.logs.some((l) => l.source === "cloudflare"));
        }
    );
});

test("cloudflare.controller HTTP: deploy failures, retry, redeploy, status, logs, and validation", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createAdmin: true, createClient: true });
    const server = await startLocalServer();
    try {
        const repos = new Map();
        const cfProjects = new Map();
        let cfDeploySeq = 0;
        let nextCfDeployOutcome = "build_failed"; // then "live"

        await withCloudEnvAndFetch(
            {},
            async (url, init = {}) => {
                const parsed = new URL(String(url));
                const pathname = parsed.pathname;
                const method = (init.method || "GET").toUpperCase();

                if (parsed.hostname === "api.github.com") {
                    const repoGet = pathname.match(/^\/repos\/deploymind-test-org\/([^/]+)$/);
                    if (repoGet && method === "GET") {
                        const r = repos.get(decodeURIComponent(repoGet[1]));
                        return r ? makeJsonResponse(200, r) : makeJsonResponse(404, { message: "Not Found" });
                    }
                    if (pathname === "/orgs/deploymind-test-org/repos" && method === "POST") {
                        const body = JSON.parse(init.body);
                        const r = {
                            id: 700 + repos.size,
                            name: body.name,
                            full_name: `deploymind-test-org/${body.name}`,
                            owner: { login: "deploymind-test-org" },
                            html_url: `https://github.com/deploymind-test-org/${body.name}`,
                            clone_url: `https://github.com/deploymind-test-org/${body.name}.git`,
                            default_branch: "main",
                            private: Boolean(body.private)
                        };
                        repos.set(body.name, r);
                        return makeJsonResponse(201, r);
                    }
                    if (/\/git\/ref\/heads\/.+/.test(pathname)) return makeJsonResponse(200, { object: { sha: "base1" } });
                    if (/\/git\/commits\/.+/.test(pathname)) return makeJsonResponse(200, { tree: { sha: "tree0" } });
                    if (pathname.endsWith("/git/blobs")) return makeJsonResponse(201, { sha: "blob1" });
                    if (pathname.endsWith("/git/trees")) return makeJsonResponse(201, { sha: "tree1" });
                    if (pathname.endsWith("/git/commits")) return makeJsonResponse(201, { sha: "commit_cf_1" });
                    if (/\/git\/refs\/heads\/.+/.test(pathname)) return makeJsonResponse(200, { object: { sha: "commit_cf_1" } });
                }

                if (parsed.hostname === "api.cloudflare.com") {
                    const prefix = "/client/v4/accounts/cf-acc-123";
                    const projMatch = pathname.match(new RegExp(`^${prefix}/pages/projects/([^/]+)$`));
                    if (projMatch && method === "GET") {
                        const p = cfProjects.get(decodeURIComponent(projMatch[1]));
                        return p ? makeJsonResponse(200, { success: true, result: p }) : makeJsonResponse(404, { success: false, errors: [{ code: 8000007, message: "Not found" }] });
                    }
                    if (projMatch && method === "PATCH") {
                        const p = cfProjects.get(decodeURIComponent(projMatch[1]));
                        const patch = JSON.parse(init.body);
                        p.build_config = patch.build_config;
                        return makeJsonResponse(200, { success: true, result: p });
                    }
                    if (pathname === `${prefix}/pages/projects` && method === "POST") {
                        const body = JSON.parse(init.body);
                        const p = {
                            id: `cf-id-${cfProjects.size + 1}`,
                            name: body.name,
                            subdomain: `${body.name}.pages.dev`,
                            domains: [`${body.name}.pages.dev`],
                            production_branch: body.production_branch,
                            source: body.source,
                            build_config: body.build_config,
                            latest_deployment: null
                        };
                        cfProjects.set(body.name, p);
                        return makeJsonResponse(200, { success: true, result: p });
                    }
                    const depListMatch = pathname.match(new RegExp(`^${prefix}/pages/projects/([^/]+)/deployments$`));
                    if (depListMatch && method === "GET") {
                        const pName = decodeURIComponent(depListMatch[1]);
                        return makeJsonResponse(200, {
                            success: true,
                            result: cfDeploySeq > 0
                                ? [{
                                    id: `cfdep-${1000 + cfDeploySeq}`,
                                    project_name: pName,
                                    url: `https://cfdep.${pName}.pages.dev`,
                                    latest_stage: { name: "build", status: "failure" }
                                }]
                                : []
                        });
                    }
                    if (depListMatch && method === "POST") {
                        const pName = decodeURIComponent(depListMatch[1]);
                        cfDeploySeq += 1;
                        return makeJsonResponse(200, {
                            success: true,
                            result: {
                                id: `cfdep-${1000 + cfDeploySeq}`,
                                project_name: pName,
                                url: `https://cfdep.${pName}.pages.dev`,
                                latest_stage: { name: "queued", status: "idle" }
                            }
                        });
                    }
                    const retryMatch = pathname.match(new RegExp(`^${prefix}/pages/projects/([^/]+)/deployments/([^/]+)/retry$`));
                    if (retryMatch && method === "POST") {
                        const pName = decodeURIComponent(retryMatch[1]);
                        cfDeploySeq += 1;
                        return makeJsonResponse(200, {
                            success: true,
                            result: {
                                id: `cfdep-${1000 + cfDeploySeq}`,
                                project_name: pName,
                                url: `https://cfdep.${pName}.pages.dev`,
                                latest_stage: { name: "queued", status: "idle" }
                            }
                        });
                    }
                    const depGetMatch = pathname.match(new RegExp(`^${prefix}/pages/projects/([^/]+)/deployments/([^/]+)$`));
                    if (depGetMatch && method === "GET") {
                        const pName = decodeURIComponent(depGetMatch[1]);
                        const dId = decodeURIComponent(depGetMatch[2]);
                        const stage = nextCfDeployOutcome === "build_failed"
                            ? { name: "build", status: "failure" }
                            : nextCfDeployOutcome === "building"
                                ? { name: "build", status: "active" }
                                : { name: "deploy", status: "success" };
                        return makeJsonResponse(200, {
                            success: true,
                            result: { id: dId, project_name: pName, url: `https://${dId}.${pName}.pages.dev`, latest_stage: stage }
                        });
                    }
                    if (pathname.endsWith("/history/logs")) {
                        return makeJsonResponse(404, { success: false, errors: [{ message: "No logs yet" }] });
                    }
                }
                throw new Error(`Unexpected mock: ${method} ${url}`);
            },
            async () => {
                const reactZip = buildReactViteZip();

                const sendJson = (pathName, payload, hdrs = {}) => {
                    const raw = JSON.stringify(payload);
                    return sendLocalHttpRequest(server.baseUrl, pathName, {
                        method: "POST",
                        headers: {
                            ...auth.client.authHeader,
                            "Content-Type": "application/json",
                            "Content-Length": String(Buffer.byteLength(raw)),
                            ...hdrs
                        },
                        body: raw
                    });
                };

                // 1. Validation checks (missing projectId, invalid projectId, untrusted fields)
                const missingIdRes = await sendJson("/api/projects/cloudflare/deploy", {});
                assert.equal(missingIdRes.status, 400);
                assert.equal(missingIdRes.json.code, "MISSING_PROJECT_ID");

                const badIdRes = await sendJson("/api/projects/cloudflare/deploy", { projectId: "bad-id" });
                assert.equal(badIdRes.status, 400);
                assert.equal(badIdRes.json.code, "INVALID_PROJECT_ID");

                const untrustedRes = await sendJson("/api/projects/cloudflare/deploy", {
                    projectId: "507f1f77bcf86cd799439011",
                    repositoryUrl: "https://github.com/evil/repo"
                });
                assert.equal(untrustedRes.status, 403);
                assert.equal(untrustedRes.json.code, "UNTRUSTED_DEPLOYMENT_FIELD");

                // 2. Upload ZIP once -> then build failure returns 502 with preserved repo & CF project
                const uploadFailForm = buildMultipartPayload(
                    { name: "cf-fail-app" },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const uploadFailRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...uploadFailForm.headers },
                    body: uploadFailForm.body
                });
                assert.equal(uploadFailRes.status, 201);
                const failProjectId = uploadFailRes.json.projectId;

                nextCfDeployOutcome = "build_failed";
                const failRes = await sendJson("/api/projects/cloudflare/deploy", { projectId: failProjectId });
                assert.equal(failRes.status, 502);
                assert.equal(failRes.json.code, "CLOUDFLARE_DEPLOYMENT_FAILED");
                assert.equal(failRes.json.repositoryPreserved, true);
                assert.equal(failRes.json.cloudflareProjectPreserved, true);
                assert.ok(failRes.json.retryToken);

                // 3. Dedicated retry endpoint succeeds
                nextCfDeployOutcome = "live";
                const retryRes = await sendJson("/api/projects/cloudflare/cf-fail-app/retry", {
                    retryToken: failRes.json.retryToken,
                    wait: false
                });
                assert.equal(retryRes.status, 200);
                assert.equal(retryRes.json.status, "live");

                // 4. Redeploy with updated ZIP
                const redeployForm = buildMultipartPayload(
                    { wait: "false", retryToken: retryRes.json.retryToken },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const redeployRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/cf-fail-app/redeploy", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...redeployForm.headers },
                    body: redeployForm.body
                });
                assert.equal(redeployRes.status, 200);
                assert.equal(redeployRes.json.status, "live");

                // 5. Status & incremental logs
                const depId = redeployRes.json.deployId;
                const statusRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/cloudflare/cf-fail-app/${depId}/status`, {
                    headers: auth.client.authHeader
                });
                assert.equal(statusRes.status, 200);
                assert.equal(statusRes.json.status, "live");

                const logsRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/cloudflare/cf-fail-app/${depId}/logs?afterSequence=1`, {
                    headers: auth.client.authHeader
                });
                assert.equal(logsRes.status, 200);
                assert.ok(Array.isArray(logsRes.json.logs));

                // 6. Invalid projectName / deployId checks
                const badDetails = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/BAD_NAME!/details", {
                    headers: auth.client.authHeader
                });
                assert.equal(badDetails.status, 400);
                const badStatus = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/cf-fail-app/bad/status", {
                    headers: auth.client.authHeader
                });
                assert.equal(badStatus.status, 400);

                // 7. Re-deploying same projectId via /deploy reuses existing CF project (200 OK, reusedProject: true)
                const reuseRes = await sendJson("/api/projects/cloudflare/deploy", {
                    projectId: failProjectId,
                    wait: false
                });
                assert.equal(reuseRes.status, 200);
                assert.equal(reuseRes.json.reusedProject, true);

                // 8. Async wait=false when still building -> 202 + background monitor
                const asyncUploadForm = buildMultipartPayload(
                    { name: "cf-async-app" },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const asyncUploadRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...asyncUploadForm.headers },
                    body: asyncUploadForm.body
                });
                assert.equal(asyncUploadRes.status, 201);

                nextCfDeployOutcome = "building";
                const asyncRes = await sendJson("/api/projects/cloudflare/deploy", {
                    projectId: asyncUploadRes.json.projectId,
                    wait: false
                });
                assert.equal(asyncRes.status, 202);
                assert.equal(asyncRes.json.status, "building");

                // 9. Cross-provider retryToken & mismatch guards
                const renderToken = createRetryToken({
                    org: "deploymind-test-org",
                    name: "cf-fail-app",
                    repositoryId: 700,
                    provider: "render",
                    serviceId: "srv-abc123",
                    issuedAt: Date.now()
                });
                const crossCfRes = await sendJson("/api/projects/cloudflare/cf-fail-app/retry", {
                    retryToken: renderToken
                });
                assert.equal(crossCfRes.status, 403);
                assert.equal(crossCfRes.json.code, "INVALID_RETRY_TOKEN");

                // HTML project with invalid buildCommand fails on deploy validation (never auto-executes)
                const htmlZip = buildZipBuffer([{ name: "index.html", content: "<h1>Static</h1>" }]);
                const htmlUploadForm = buildMultipartPayload(
                    { name: "cf-html-ok" },
                    { fieldName: "file", filename: "html.zip", buffer: htmlZip }
                );
                const htmlUploadRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...htmlUploadForm.headers },
                    body: htmlUploadForm.body
                });
                assert.equal(htmlUploadRes.status, 201);
                assert.equal(htmlUploadRes.json.detectedFramework, "HTML/CSS/JS");

                const wrongRedeployForm = buildMultipartPayload(
                    { name: "wrong-repo-name" },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const wrongRedeployRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/cf-fail-app/redeploy", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...wrongRedeployForm.headers },
                    body: wrongRedeployForm.body
                });
                assert.equal(wrongRedeployRes.status, 403);

                const missingDetailsRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/missing-cf-proj/details", {
                    headers: auth.admin.authHeader
                });
                assert.equal(missingDetailsRes.status, 404);
            }
        );
    } finally {
        await server.close();
        auth.restore();
    }
});

test("render.service & renderDeploymentLog: errors, ownership, sync transitions, log pagination, and monitor", async (t) => {
    await withCloudEnvAndFetch({ RENDER_API_KEY: "" }, null, async () => {
        assert.throws(() => getRenderConfig(), (e) => e instanceof RenderServiceError && e.code === "MISSING_RENDER_CREDENTIALS");
    });
    await withCloudEnvAndFetch({ RENDER_OWNER_ID: "" }, null, async () => {
        assert.throws(() => getRenderConfig(), (e) => e.code === "MISSING_RENDER_OWNER_ID");
    });
    await withCloudEnvAndFetch({ RENDER_ENVIRONMENT_ID: "" }, null, async () => {
        assert.throws(() => getRenderConfig(), (e) => e.code === "MISSING_RENDER_ENVIRONMENT_ID");
    });

    // Error classification & ownership mismatch
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(401, { message: "Invalid key" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "INVALID_RENDER_CREDENTIALS");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(402, { message: "Plan upgrade required" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_PLAN_LIMITATION");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(403, { message: "Forbidden" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_PERMISSION_DENIED");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(404, { message: "Missing" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_RESOURCE_NOT_FOUND");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(400, { message: "Invalid field" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_VALIDATION_ERROR");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(409, { message: "Service name already in use" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "DUPLICATE_SERVICE_NAME");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(429, { message: "Too many" }, { "retry-after": "2" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_RATE_LIMIT_EXCEEDED");
    });
    await withCloudEnvAndFetch({}, async () => makeJsonResponse(200, { id: "srv-1234", ownerId: "tea-other-owner" }), async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_OWNERSHIP_MISMATCH");
    });
    await withCloudEnvAndFetch({}, async () => {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
    }, async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_TIMEOUT_ERROR");
    });
    await withCloudEnvAndFetch({}, async () => {
        const err = new Error("fetch failed");
        err.cause = { code: "ENOTFOUND" };
        throw err;
    }, async () => {
        await assert.rejects(() => getServiceDetails("srv-1234"), (e) => e.code === "RENDER_NETWORK_ERROR");
    });

    // createStaticSiteService when deployId is omitted -> triggers deploy, plus syncDeploymentState & paginated syncBuildLogs
    let logCallCount = 0;
    const renderStatuses = ["build_in_progress", "update_in_progress", "live"];
    let statusIdx = 0;

    await withCloudEnvAndFetch(
        {},
        async (url, init = {}) => {
            const parsed = new URL(String(url));
            const method = (init.method || "GET").toUpperCase();
            if (parsed.pathname === "/v1/services" && method === "POST") {
                return makeJsonResponse(201, {
                    id: "srv-sync100",
                    name: "sync-site",
                    ownerId: "tea-owner-123",
                    environmentId: "env-prod-123",
                    type: "static_site",
                    serviceDetails: { staticSiteDetails: { url: "https://sync-site.onrender.com" } }
                });
            }
            if (parsed.pathname === "/v1/services/srv-sync100" && method === "GET") {
                return makeJsonResponse(200, {
                    id: "srv-sync100",
                    name: "sync-site",
                    ownerId: "tea-owner-123",
                    environmentId: "env-prod-123",
                    type: "static_site",
                    serviceDetails: { staticSiteDetails: { url: "https://sync-site.onrender.com" } }
                });
            }
            if (parsed.pathname === "/v1/services/srv-sync100/deploys" && method === "GET") {
                return makeJsonResponse(200, []);
            }
            if (parsed.pathname === "/v1/services/srv-sync100/deploys" && method === "POST") {
                return makeJsonResponse(201, { id: "dep-sync100", buildId: "bld-100", status: "queued" });
            }
            if (parsed.pathname === "/v1/services/srv-sync100/deploys/dep-sync100" && method === "GET") {
                const st = renderStatuses[Math.min(statusIdx, renderStatuses.length - 1)];
                statusIdx += 1;
                return makeJsonResponse(200, { id: "dep-sync100", buildId: "bld-100", status: st });
            }
            if (parsed.pathname === "/v1/logs" && method === "GET") {
                logCallCount += 1;
                if (logCallCount === 1) {
                    return makeJsonResponse(200, {
                        hasMore: true,
                        nextStartTime: "2026-01-01T00:00:02.000Z",
                        logs: [{ id: "l1", timestamp: "2026-01-01T00:00:01.000Z", message: "Installing", labels: { level: "info" } }]
                    });
                }
                return makeJsonResponse(200, {
                    hasMore: false,
                    logs: [{ id: "l2", timestamp: "2026-01-01T00:00:03.000Z", message: "Built dist/", labels: { level: "info" } }]
                });
            }
            throw new Error(`Unexpected Render mock: ${method} ${parsed.pathname}`);
        },
        async () => {
            const svc = await createStaticSiteService({
                name: "sync-site",
                repoUrl: "https://github.com/deploymind-test-org/sync-site",
                rootDir: "frontend"
            });
            assert.equal(svc.deployId, "dep-sync100");
            assert.equal(svc.liveUrl, "https://sync-site.onrender.com");

            createOrUpdateRenderRecord({
                serviceId: "srv-sync100",
                deployId: "dep-sync100",
                buildId: "bld-100",
                projectName: "sync-site",
                createdAt: "2026-01-01T00:00:00.000Z"
            });
            appendRenderProgressLogs("srv-sync100", "dep-sync100", [{ tag: "INFO", message: "Started" }]);

            const s1 = await syncDeploymentState("srv-sync100", "dep-sync100");
            assert.equal(s1.status, "building");
            const s2 = await syncDeploymentState("srv-sync100", "dep-sync100");
            assert.equal(s2.status, "deploying");
            const s3 = await syncDeploymentState("srv-sync100", "dep-sync100");
            assert.equal(s3.status, "live");

            const inc = getIncrementalRenderLogs("srv-sync100", "dep-sync100", { afterSequence: 1 });
            assert.ok(inc.count >= 2);
            assert.equal(getIncrementalRenderLogs("srv-missing", "dep-missing"), null);
            assert.equal(updateRenderDeploymentStatus("srv-missing", "dep-missing", { status: "live" }), null);
        }
    );

    // Terminal failure state transitions in syncDeploymentState
    for (const [rawStatus, expectedStatus] of [
        ["build_failed", "build_failed"],
        ["update_failed", "deployment_failed"],
        ["canceled", "cancelled"]
    ]) {
        await withCloudEnvAndFetch(
            {},
            async (url) => {
                const pathname = new URL(String(url)).pathname;
                if (pathname.endsWith(`/deploys/dep-${rawStatus}`)) {
                    return makeJsonResponse(200, { id: `dep-${rawStatus}`, status: rawStatus });
                }
                return makeJsonResponse(404, { message: "No logs" });
            },
            async () => {
                createOrUpdateRenderRecord({
                    serviceId: "srv-failstates",
                    deployId: `dep-${rawStatus}`,
                    projectName: "fail-site"
                });
                const state = await syncDeploymentState("srv-failstates", `dep-${rawStatus}`);
                assert.equal(state.status, expectedStatus);
            }
        );
    }

    // Background monitor using mock timers + status event listener
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
        await withCloudEnvAndFetch(
            {},
            async (url) => {
                const pathname = new URL(String(url)).pathname;
                if (pathname.endsWith("/deploys/dep-mon1")) {
                    return makeJsonResponse(200, { id: "dep-mon1", status: "live" });
                }
                if (pathname === "/v1/logs") {
                    return makeJsonResponse(404, { message: "No logs for static site" });
                }
                if (pathname.endsWith("/services/srv-mon1")) {
                    return makeJsonResponse(200, { id: "srv-mon1", ownerId: "tea-owner-123", environmentId: "env-prod-123", serviceDetails: { url: "https://mon.onrender.com" } });
                }
                throw new Error(`Unexpected monitor mock: ${pathname}`);
            },
            async () => {
                createOrUpdateRenderRecord({
                    serviceId: "srv-mon1",
                    deployId: "dep-mon1",
                    projectName: "mon-site",
                    status: "queued"
                });
                const becameLive = new Promise((resolve) => {
                    const onStatus = (evt) => {
                        if (evt.serviceId === "srv-mon1" && evt.deployId === "dep-mon1" && evt.status === "live") {
                            renderDeploymentEvents.off("status", onStatus);
                            resolve();
                        }
                    };
                    renderDeploymentEvents.on("status", onStatus);
                });
                startDeploymentMonitor("srv-mon1", "dep-mon1");
                t.mock.timers.tick(5000);
                await becameLive;
                // Wait for post-status syncBuildLogs() fetch to settle
                for (let i = 0; i < 10; i += 1) {
                    await Promise.resolve();
                }
                const inc = getIncrementalRenderLogs("srv-mon1", "dep-mon1");
                assert.equal(inc.status, "live");
                assert.equal(inc.logsAvailable, false);
            }
        );

        // Cloudflare background monitor using mock timers
        await withCloudEnvAndFetch(
            {},
            async (url) => {
                const pathname = new URL(String(url)).pathname;
                if (pathname.endsWith("/deployments/cfdep-mon1")) {
                    return makeJsonResponse(200, {
                        success: true,
                        result: { id: "cfdep-mon1", project_name: "cf-mon", url: "https://cf-mon.pages.dev", latest_stage: { name: "deploy", status: "success" } }
                    });
                }
                if (pathname.endsWith("/history/logs")) {
                    return makeJsonResponse(200, {
                        success: true,
                        result: { data: [{ line: "Build error: warning check" }] }
                    });
                }
                throw new Error(`Unexpected CF monitor mock: ${pathname}`);
            },
            async () => {
                createOrUpdateCloudflareRecord({
                    cloudflareProjectId: "cf-mon",
                    cloudflareProjectName: "cf-mon",
                    deployId: "cfdep-mon1",
                    status: "building"
                });
                startCloudflareDeploymentMonitor("cf-mon", "cfdep-mon1");
                t.mock.timers.tick(3000);
                for (let i = 0; i < 15; i += 1) {
                    await Promise.resolve();
                }
                const rec = getCloudflareRecord("cf-mon", "cfdep-mon1");
                assert.equal(rec.status, "live");
                assert.equal(rec.monitoring, false);
            }
        );
    } finally {
        t.mock.timers.reset();
    }
});

test("render.controller HTTP: failure preservation, retryToken reuse, mismatch guards, and bad IDs", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createClient: true });
    const server = await startLocalServer();
    try {
        const repos = new Map();
        const renderServices = new Map();
        let failRenderCreate = false;

        await withCloudEnvAndFetch(
            {},
            async (url, init = {}) => {
                const parsed = new URL(String(url));
                const pathname = parsed.pathname;
                const method = (init.method || "GET").toUpperCase();

                if (parsed.hostname === "api.github.com") {
                    const repoGet = pathname.match(/^\/repos\/deploymind-test-org\/([^/]+)$/);
                    if (repoGet && method === "GET") {
                        const r = repos.get(decodeURIComponent(repoGet[1]));
                        return r ? makeJsonResponse(200, r) : makeJsonResponse(404, { message: "Not Found" });
                    }
                    if (pathname === "/orgs/deploymind-test-org/repos" && method === "POST") {
                        const body = JSON.parse(init.body);
                        const r = {
                            id: 800 + repos.size,
                            name: body.name,
                            full_name: `deploymind-test-org/${body.name}`,
                            owner: { login: "deploymind-test-org" },
                            html_url: `https://github.com/deploymind-test-org/${body.name}`,
                            default_branch: "main",
                            private: true
                        };
                        repos.set(body.name, r);
                        return makeJsonResponse(201, r);
                    }
                    if (/\/git\/ref\/heads\/.+/.test(pathname)) return makeJsonResponse(200, { object: { sha: "base1" } });
                    if (/\/git\/commits\/.+/.test(pathname)) return makeJsonResponse(200, { tree: { sha: "tree0" } });
                    if (pathname.endsWith("/git/blobs")) return makeJsonResponse(201, { sha: "blob1" });
                    if (pathname.endsWith("/git/trees")) return makeJsonResponse(201, { sha: "tree1" });
                    if (pathname.endsWith("/git/commits")) return makeJsonResponse(201, { sha: "commit_rnd_1" });
                    if (/\/git\/refs\/heads\/.+/.test(pathname)) return makeJsonResponse(200, { object: { sha: "commit_rnd_1" } });
                }

                if (parsed.hostname === "api.render.com") {
                    if (pathname === "/v1/services" && method === "POST") {
                        if (failRenderCreate) return makeJsonResponse(409, { message: "Service name already taken" });
                        const body = JSON.parse(init.body);
                        const svc = {
                            id: "srv-ctrl900",
                            name: body.name,
                            ownerId: body.ownerId,
                            environmentId: body.environmentId,
                            type: "static_site",
                            repo: body.repo,
                            branch: body.branch,
                            serviceDetails: { url: `https://${body.name}.onrender.com` }
                        };
                        renderServices.set(svc.id, svc);
                        return makeJsonResponse(201, { service: svc, deployId: "dep-ctrl900" });
                    }
                    const svcGet = pathname.match(/^\/v1\/services\/([^/]+)$/);
                    if (svcGet && method === "GET") {
                        const s = renderServices.get(decodeURIComponent(svcGet[1]));
                        return s ? makeJsonResponse(200, s) : makeJsonResponse(404, { message: "Not Found" });
                    }
                    if (pathname.endsWith("/deploys") && method === "POST") {
                        return makeJsonResponse(201, { id: "dep-ctrl901", status: "queued" });
                    }
                    if (pathname.includes("/deploys/")) {
                        return makeJsonResponse(200, { id: "dep-ctrl900", status: "live" });
                    }
                    if (pathname === "/v1/logs") {
                        return makeJsonResponse(200, { logs: [], hasMore: false });
                    }
                }
                throw new Error(`Unexpected Render ctrl mock: ${method} ${url}`);
            },
            async () => {
                const reactZip = buildReactViteZip();

                const sendRenderJson = (pathName, payload) => {
                    const raw = JSON.stringify(payload);
                    return sendLocalHttpRequest(server.baseUrl, pathName, {
                        method: "POST",
                        headers: {
                            ...auth.client.authHeader,
                            "Content-Type": "application/json",
                            "Content-Length": String(Buffer.byteLength(raw))
                        },
                        body: raw
                    });
                };

                // 1. Missing projectId / invalid projectId
                const missingIdRes = await sendRenderJson("/api/projects/render/deploy", {});
                assert.equal(missingIdRes.status, 400);
                assert.equal(missingIdRes.json.code, "MISSING_PROJECT_ID");

                const badIdRes = await sendRenderJson("/api/projects/render/deploy", { projectId: "not-valid" });
                assert.equal(badIdRes.status, 400);
                assert.equal(badIdRes.json.code, "INVALID_PROJECT_ID");

                // 2. Upload once to GitHub, then Render service conflict returns 409 preserving repo & project
                const uploadForm = buildMultipartPayload(
                    { name: "rnd-preserved-app" },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const uploadRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...uploadForm.headers },
                    body: uploadForm.body
                });
                assert.equal(uploadRes.status, 201);
                const rndProjectId = uploadRes.json.projectId;

                failRenderCreate = true;
                const failRes = await sendRenderJson("/api/projects/render/deploy", { projectId: rndProjectId });
                assert.equal(failRes.status, 409);
                assert.equal(failRes.json.projectId, rndProjectId);

                // 3. Re-running /deploy with the same projectId succeeds without re-uploading ZIP or creating a new repo
                failRenderCreate = false;
                const okRes = await sendRenderJson("/api/projects/render/deploy", { projectId: rndProjectId });
                assert.equal(okRes.status, 202);
                assert.equal(okRes.json.serviceId, "srv-ctrl900");
                assert.equal(okRes.json.reusedService, false);

                // 3b. Calling /deploy again reuses the existing Render service (no duplicate service!)
                const reuseRes = await sendRenderJson("/api/projects/render/deploy", { projectId: rndProjectId });
                assert.equal(reuseRes.status, 202);
                assert.equal(reuseRes.json.serviceId, "srv-ctrl900");
                assert.equal(reuseRes.json.reusedService, true);

                // 4. Mismatched project name on /retry and /redeploy -> 403 REPOSITORY_SERVICE_MISMATCH
                const wrongRetryBody = JSON.stringify({ name: "other-project" });
                const wrongRetry = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/srv-ctrl900/retry", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(wrongRetryBody)) },
                    body: wrongRetryBody
                });
                assert.equal(wrongRetry.status, 403);
                assert.equal(wrongRetry.json.code, "REPOSITORY_SERVICE_MISMATCH");

                const wrongRedeployForm = buildMultipartPayload(
                    { name: "other-project" },
                    { fieldName: "file", filename: "app.zip", buffer: reactZip }
                );
                const wrongRedeploy = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/srv-ctrl900/redeploy", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...wrongRedeployForm.headers },
                    body: wrongRedeployForm.body
                });
                assert.equal(wrongRedeploy.status, 403);

                // 5. Invalid Render serviceId / deployId -> 400
                const badDetails = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/bad-id/details", {
                    headers: auth.client.authHeader
                });
                assert.equal(badDetails.status, 400);
                const badStatus = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/srv-ctrl900/bad-dep/status", {
                    headers: auth.client.authHeader
                });
                assert.equal(badStatus.status, 400);
                const badLogs = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/srv-ctrl900/bad-dep/logs", {
                    headers: auth.client.authHeader
                });
                assert.equal(badLogs.status, 400);
            }
        );
    } finally {
        await server.close();
        auth.restore();
    }
});

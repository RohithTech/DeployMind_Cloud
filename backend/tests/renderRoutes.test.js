import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import app from "../server.js";
import renderRoutes from "../routes/render.routes.js";
import ruleBasedRoutes from "../routes/ruleBased.routes.js";
import * as renderController from "../controllers/render.controller.js";
import { analyzeProjectRuleBased, analyzeErrorLogRuleBased } from "../controllers/ruleBased.controller.js";
import { buildZipBuffer, createInMemoryAuthAndProjectMocks } from "./testHelpers.js";

const startTestServer = async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve) => server.close(resolve))
    };
};

/**
 * Send an HTTP request directly via node:http so globalThis.fetch can remain
 * strictly mocked for outbound provider APIs (GitHub, Render, Cloudflare).
 */
const sendLocalHttpRequest = (baseUrl, pathName, { method = "GET", headers = {}, body = null } = {}) => {
    return new Promise((resolve, reject) => {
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
                res.on("data", (chunk) => chunks.push(chunk));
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
        if (body) {
            req.write(body);
        }
        req.end();
    });
};

const buildMultipartPayload = (fields = {}, fileField = null) => {
    const boundary = `----DeployMindTestBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
    const parts = [];

    for (const [key, value] of Object.entries(fields)) {
        parts.push(
            Buffer.from(
                `--${boundary}\r\n` +
                `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
                `${value}\r\n`,
                "utf8"
            )
        );
    }

    if (fileField) {
        parts.push(
            Buffer.from(
                `--${boundary}\r\n` +
                `Content-Disposition: form-data; name="${fileField.fieldName}"; filename="${fileField.filename}"\r\n` +
                `Content-Type: application/zip\r\n\r\n`,
                "utf8"
            )
        );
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

const buildReactViteZip = () => buildZipBuffer([
    {
        name: "package.json",
        content: JSON.stringify({
            name: "react-counter-test",
            scripts: { dev: "vite", build: "vite build" },
            dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
            devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" }
        })
    },
    { name: "package-lock.json", content: "{}" },
    { name: "vite.config.js", content: "export default {};" },
    { name: "index.html", content: "<!doctype html><html><body><div id='root'></div></body></html>" },
    { name: "src/App.jsx", content: "export default function App() { return <h1>Counter</h1>; }" }
]);

const makeJsonResponse = (status, data) => new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
});

const getRouteHandlerMap = (router) => {
    const map = new Map();
    for (const layer of router.stack) {
        if (!layer.route) continue;
        const path = layer.route.path;
        for (const routeLayer of layer.route.stack) {
            const method = routeLayer.method ? routeLayer.method.toUpperCase() : null;
            if (!method) continue;
            const key = `${method} ${path}`;
            if (!map.has(key)) {
                map.set(key, []);
            }
            map.get(key).push(routeLayer.handle);
        }
    }
    return map;
};

test("Render and rule-based routers mount the expected handlers", () => {
    const renderMap = getRouteHandlerMap(renderRoutes);
    const ruleBasedMap = getRouteHandlerMap(ruleBasedRoutes);

    assert.equal(renderMap.get("POST /deploy").at(-1), renderController.deployRender);
    assert.equal(renderMap.get("GET /:serviceId/details").at(-1), renderController.getRenderServiceDetails);
    assert.equal(renderMap.get("POST /:serviceId/retry").at(-1), renderController.retryRenderDeployment);
    assert.equal(renderMap.get("POST /:serviceId/redeploy").at(-1), renderController.redeployRenderProject);
    assert.equal(renderMap.get("GET /:serviceId/:deployId/status").at(-1), renderController.getRenderDeploymentStatus);
    assert.equal(renderMap.get("GET /:serviceId/:deployId/logs").at(-1), renderController.getRenderDeploymentLogs);

    assert.equal(ruleBasedMap.get("POST /analyze").at(-1), analyzeProjectRuleBased);
    assert.equal(ruleBasedMap.get("POST /analyze-error").at(-1), analyzeErrorLogRuleBased);
});

test("Render provider routes, Cloudflare routes, and /api/rulebased/analyze-error with mocked providers", async () => {
    const savedEnv = { ...process.env };
    const originalFetch = globalThis.fetch;

    process.env.GITHUB_TOKEN = "ghp_testmocktoken1234567890abcdef";
    process.env.GITHUB_ORG = "deploymind-test-org";
    process.env.RENDER_API_KEY = "rnd_testmockkey";
    process.env.RENDER_OWNER_ID = "tea-testowner";
    process.env.RENDER_ENVIRONMENT_ID = "env-testenv";
    process.env.RENDER_API_URL = "https://api.render.com/v1";
    process.env.CLOUDFLARE_ACCOUNT_ID = "cf-account-test";
    process.env.CLOUDFLARE_API_TOKEN = "cf-token-test";
    process.env.CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4";

    const createdRepos = new Map();
    const renderServices = new Map();
    const cfProjects = new Map();
    let renderDeployCounter = 0;
    let cfDeployCounter = 0;

    globalThis.fetch = async (url, init = {}) => {
        const parsed = new URL(String(url));
        const method = (init.method || "GET").toUpperCase();
        const pathname = parsed.pathname;

        // Mock GitHub API
        if (parsed.hostname === "api.github.com") {
            const repoMatch = pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);
            if (repoMatch && method === "GET") {
                const repoName = decodeURIComponent(repoMatch[2]);
                const existing = createdRepos.get(repoName);
                if (!existing) {
                    return makeJsonResponse(404, { message: "Not Found" });
                }
                return makeJsonResponse(200, existing);
            }

            if (pathname === `/orgs/${process.env.GITHUB_ORG}/repos` && method === "POST") {
                const body = JSON.parse(init.body);
                const repo = {
                    id: 90000 + createdRepos.size + 1,
                    name: body.name,
                    full_name: `${process.env.GITHUB_ORG}/${body.name}`,
                    owner: { login: process.env.GITHUB_ORG },
                    html_url: `https://github.com/${process.env.GITHUB_ORG}/${body.name}`,
                    clone_url: `https://github.com/${process.env.GITHUB_ORG}/${body.name}.git`,
                    default_branch: "main",
                    private: Boolean(body.private),
                    visibility: body.private ? "private" : "public"
                };
                createdRepos.set(body.name, repo);
                return makeJsonResponse(201, repo);
            }

            if (/\/git\/ref\/heads\/.+/.test(pathname) && method === "GET") {
                return makeJsonResponse(200, { object: { sha: "basecommitsha1234567" } });
            }
            if (/\/git\/refs\/heads\/.+/.test(pathname) && method === "PATCH") {
                return makeJsonResponse(200, { object: { sha: "newcommitsha12345678" } });
            }
            if (/\/git\/commits\/.+/.test(pathname) && method === "GET") {
                return makeJsonResponse(200, { tree: { sha: "basetreesha1234567" } });
            }
            if (/\/git\/blobs$/.test(pathname) && method === "POST") {
                return makeJsonResponse(201, { sha: "blobsha1234567" });
            }
            if (/\/git\/trees$/.test(pathname) && method === "POST") {
                return makeJsonResponse(201, { sha: "newtreesha1234567" });
            }
            if (/\/git\/commits$/.test(pathname) && method === "POST") {
                return makeJsonResponse(201, { sha: "newcommitsha12345678" });
            }

            throw new Error(`Unexpected mocked GitHub call: ${method} ${url}`);
        }

        // Mock Render API
        if (parsed.hostname === "api.render.com") {
            if (pathname === "/v1/services" && method === "POST") {
                const body = JSON.parse(init.body);
                const serviceId = `srv-mock${renderServices.size + 1001}`;
                renderDeployCounter += 1;
                const deployId = `dep-mock${1000 + renderDeployCounter}`;
                const service = {
                    id: serviceId,
                    name: body.name,
                    ownerId: body.ownerId,
                    environmentId: body.environmentId,
                    type: body.type,
                    repo: body.repo,
                    branch: body.branch,
                    rootDir: body.rootDir || "",
                    autoDeployTrigger: body.autoDeployTrigger,
                    dashboardUrl: `https://dashboard.render.com/static/${serviceId}`,
                    serviceDetails: {
                        url: `https://${body.name}.onrender.com`,
                        buildCommand: body.serviceDetails.buildCommand,
                        publishPath: body.serviceDetails.publishPath
                    }
                };
                renderServices.set(serviceId, service);
                return makeJsonResponse(201, { service, deployId });
            }

            const serviceGetMatch = pathname.match(/^\/v1\/services\/([^/]+)$/);
            if (serviceGetMatch && method === "GET") {
                const serviceId = decodeURIComponent(serviceGetMatch[1]);
                const service = renderServices.get(serviceId);
                if (!service) {
                    return makeJsonResponse(404, { message: "Service not found" });
                }
                return makeJsonResponse(200, service);
            }

            const deployPostMatch = pathname.match(/^\/v1\/services\/([^/]+)\/deploys$/);
            if (deployPostMatch && method === "POST") {
                renderDeployCounter += 1;
                const deployId = `dep-mock${1000 + renderDeployCounter}`;
                return makeJsonResponse(201, {
                    id: deployId,
                    status: "queued"
                });
            }

            const deployGetMatch = pathname.match(/^\/v1\/services\/([^/]+)\/deploys\/([^/]+)$/);
            if (deployGetMatch && method === "GET") {
                return makeJsonResponse(200, {
                    id: decodeURIComponent(deployGetMatch[2]),
                    status: "live"
                });
            }

            if (pathname === "/v1/logs" && method === "GET") {
                return makeJsonResponse(200, { logs: [], hasMore: false });
            }

            throw new Error(`Unexpected mocked Render call: ${method} ${url}`);
        }

        // Mock Cloudflare API
        if (parsed.hostname === "api.cloudflare.com") {
            const accountPrefix = `/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}`;

            const cfProjMatch = pathname.match(new RegExp(`^${accountPrefix}/pages/projects/([^/]+)$`));
            if (cfProjMatch && method === "GET") {
                const projName = decodeURIComponent(cfProjMatch[1]);
                const project = cfProjects.get(projName);
                if (!project) {
                    return makeJsonResponse(404, {
                        success: false,
                        errors: [{ code: 8000007, message: "Project not found" }]
                    });
                }
                return makeJsonResponse(200, { success: true, result: project });
            }

            if (pathname === `${accountPrefix}/pages/projects` && method === "POST") {
                const body = JSON.parse(init.body);
                const project = {
                    id: `cf-proj-${cfProjects.size + 1}`,
                    name: body.name,
                    subdomain: `${body.name}.pages.dev`,
                    domains: [`${body.name}.pages.dev`],
                    production_branch: body.production_branch || "main",
                    source: body.source,
                    build_config: body.build_config,
                    latest_deployment: null
                };
                cfProjects.set(body.name, project);
                return makeJsonResponse(200, { success: true, result: project });
            }

            const cfDeploysMatch = pathname.match(new RegExp(`^${accountPrefix}/pages/projects/([^/]+)/deployments$`));
            if (cfDeploysMatch && method === "GET") {
                return makeJsonResponse(200, { success: true, result: [] });
            }
            if (cfDeploysMatch && method === "POST") {
                const projName = decodeURIComponent(cfDeploysMatch[1]);
                cfDeployCounter += 1;
                const deployId = `cfdep-${1000 + cfDeployCounter}`;
                const dep = {
                    id: deployId,
                    project_id: cfProjects.get(projName)?.id || "cf-proj-1",
                    project_name: projName,
                    url: `https://${deployId}.${projName}.pages.dev`,
                    latest_stage: { name: "queued", status: "idle" }
                };
                return makeJsonResponse(200, { success: true, result: dep });
            }

            const cfDeployGetMatch = pathname.match(new RegExp(`^${accountPrefix}/pages/projects/([^/]+)/deployments/([^/]+)$`));
            if (cfDeployGetMatch && method === "GET") {
                const projName = decodeURIComponent(cfDeployGetMatch[1]);
                const deployId = decodeURIComponent(cfDeployGetMatch[2]);
                return makeJsonResponse(200, {
                    success: true,
                    result: {
                        id: deployId,
                        project_id: cfProjects.get(projName)?.id || "cf-proj-1",
                        project_name: projName,
                        url: `https://${deployId}.${projName}.pages.dev`,
                        latest_stage: { name: "deploy", status: "success" }
                    }
                });
            }

            const cfLogsMatch = pathname.match(new RegExp(`^${accountPrefix}/pages/projects/([^/]+)/deployments/([^/]+)/history/logs$`));
            if (cfLogsMatch && method === "GET") {
                return makeJsonResponse(200, { success: true, result: { total: 0, data: [] } });
            }

            throw new Error(`Unexpected mocked Cloudflare call: ${method} ${url}`);
        }

        throw new Error(`Unexpected external fetch blocked during test: ${method} ${url}`);
    };

    const auth = createInMemoryAuthAndProjectMocks({ createClient: true });
    const server = await startTestServer();
    try {
        const zipBuffer = buildReactViteZip();

        // 1. Upload ZIP once via POST /api/projects/upload (no cloud deploy triggered!)
        const uploadForm = buildMultipartPayload(
            { name: "react-counter-canonical", visibility: "private" },
            { fieldName: "file", filename: "react-counter-test.zip", buffer: zipBuffer }
        );
        const uploadRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...uploadForm.headers },
            body: uploadForm.body
        });
        assert.equal(uploadRes.status, 201, JSON.stringify(uploadRes.json));
        assert.equal(uploadRes.json.detectedFramework, "React + Vite");
        assert.equal(renderServices.size, 0);
        assert.equal(cfProjects.size, 0);
        const rndProjectId = uploadRes.json.projectId;

        // 2. Canonical Render deploy: POST /api/projects/render/deploy (application/json { projectId })
        const rndDeployBody = JSON.stringify({ projectId: rndProjectId });
        const deployRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/render/deploy", {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(rndDeployBody))
            },
            body: rndDeployBody
        });

        assert.equal(deployRes.status, 202, JSON.stringify(deployRes.json));
        assert.equal(deployRes.json.success, true);
        assert.equal(deployRes.json.provider, "render");
        assert.equal(deployRes.json.framework, "React + Vite");
        assert.equal(deployRes.json.projectName, "react-counter-canonical");
        assert.equal(deployRes.json.projectId, rndProjectId);
        assert.equal(deployRes.json.repositoryUrl, uploadRes.json.repositoryUrl);
        assert.ok(deployRes.json.serviceId.startsWith("srv-"));
        assert.ok(deployRes.json.deployId.startsWith("dep-"));
        assert.ok(deployRes.json.retryToken);
        assert.equal(deployRes.json.buildConfig.buildCommand, "npm ci && npm run build");
        assert.equal(deployRes.json.buildConfig.publishPath, "dist");

        const { serviceId, deployId, retryToken } = deployRes.json;

        // 3. Upload validation preserved on /upload (wrong field name & missing file)
        const wrongFieldForm = buildMultipartPayload(
            { name: "wrong-field-app" },
            { fieldName: "zip", filename: "react-counter-test.zip", buffer: zipBuffer }
        );
        const wrongFieldRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...wrongFieldForm.headers },
            body: wrongFieldForm.body
        });
        assert.equal(wrongFieldRes.status, 400);
        assert.equal(wrongFieldRes.json.code, "UNEXPECTED_FILE_FIELD");

        // 3. Retired /api/deployments/* routes return 404
        const retiredRes = await sendLocalHttpRequest(server.baseUrl, "/api/deployments/render", {
            method: "POST"
        });
        assert.equal(retiredRes.status, 404);
        assert.equal(retiredRes.json.code, "ROUTE_NOT_FOUND");

        // 4. Render details, status, logs
        const detailsRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/details`, {
            headers: auth.client.authHeader
        });
        assert.equal(detailsRes.status, 200);
        assert.equal(detailsRes.json.provider, "render");
        assert.equal(detailsRes.json.serviceId, serviceId);

        const statusRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/${deployId}/status`, {
            headers: auth.client.authHeader
        });
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.json.provider, "render");
        assert.equal(statusRes.json.status, "live");

        const logsRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/${deployId}/logs`, {
            headers: auth.client.authHeader
        });
        assert.equal(logsRes.status, 200);
        assert.equal(logsRes.json.provider, "render");
        assert.equal(logsRes.json.serviceId, serviceId);

        // 5. Retry works without uploading another ZIP
        const retryPayload = JSON.stringify({ retryToken });
        const retryRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/retry`, {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(retryPayload))
            },
            body: retryPayload
        });
        assert.equal(retryRes.status, 202);
        assert.equal(retryRes.json.provider, "render");
        assert.equal(retryRes.json.serviceId, serviceId);
        assert.ok(retryRes.json.deployId.startsWith("dep-"));

        // 6. Redeploy works with ZIP upload
        const redeployForm = buildMultipartPayload(
            { retryToken },
            { fieldName: "file", filename: "react-counter-test.zip", buffer: zipBuffer }
        );
        const redeployRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/redeploy`, {
            method: "POST",
            headers: { ...auth.client.authHeader, ...redeployForm.headers },
            body: redeployForm.body
        });
        assert.equal(redeployRes.status, 202);
        assert.equal(redeployRes.json.provider, "render");
        assert.equal(redeployRes.json.serviceId, serviceId);
        assert.ok(redeployRes.json.deployId.startsWith("dep-"));

        // 7. Cloudflare deploy uses uploaded Project ID (JSON, no ZIP!)
        const cfUploadForm = buildMultipartPayload(
            { name: "cf-react-app" },
            { fieldName: "file", filename: "react-counter-test.zip", buffer: zipBuffer }
        );
        const cfUploadRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...cfUploadForm.headers },
            body: cfUploadForm.body
        });
        assert.equal(cfUploadRes.status, 201);

        const cfDeployBody = JSON.stringify({ projectId: cfUploadRes.json.projectId, wait: false });
        const cfDeployRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/deploy", {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(cfDeployBody))
            },
            body: cfDeployBody
        });
        assert.equal(cfDeployRes.status, 201, JSON.stringify(cfDeployRes.json));
        assert.equal(cfDeployRes.json.provider, "cloudflare");
        assert.equal(cfDeployRes.json.status, "live");
        assert.equal(cfDeployRes.json.cloudflareProjectName, "cf-react-app");

        const cfDetailsRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/cloudflare/cf-react-app/details", {
            headers: auth.client.authHeader
        });
        assert.equal(cfDetailsRes.status, 200);
        assert.equal(cfDetailsRes.json.provider, "cloudflare");
        assert.equal(cfDetailsRes.json.cloudflareProjectName, "cf-react-app");

        // 8. Cross-provider retry token rejection
        const crossRetryPayload = JSON.stringify({ retryToken: cfDeployRes.json.retryToken });
        const crossRetryRes = await sendLocalHttpRequest(server.baseUrl, `/api/projects/render/${serviceId}/retry`, {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(crossRetryPayload))
            },
            body: crossRetryPayload
        });
        assert.equal(crossRetryRes.status, 403);
        assert.equal(crossRetryRes.json.code, "INVALID_RETRY_TOKEN");

        // 9. /api/projects/analyze is not shadowed by provider routes
        const analyzeForm = buildMultipartPayload(
            {},
            { fieldName: "file", filename: "react-counter-test.zip", buffer: zipBuffer }
        );
        const analyzeRes = await sendLocalHttpRequest(server.baseUrl, "/api/projects/analyze", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...analyzeForm.headers },
            body: analyzeForm.body
        });
        assert.equal(analyzeRes.status, 200);
        assert.equal(analyzeRes.json.framework, "React + Vite");

        // 10. Shared error analysis POST /api/rulebased/analyze-error works
        const errPayload = JSON.stringify({
            error: "npm ERR! code ERESOLVE unable to resolve dependency tree",
            allowAiFallback: false
        });
        const errRes = await sendLocalHttpRequest(server.baseUrl, "/api/rulebased/analyze-error", {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(errPayload))
            },
            body: errPayload
        });
        assert.equal(errRes.status, 200);
        assert.equal(errRes.json.success, true);
        assert.equal(errRes.json.analysisMethod, "rule-based");
        assert.equal(errRes.json.primaryMatch.errorCode, "ERESOLVE");
    } finally {
        await server.close();
        auth.restore();
        globalThis.fetch = originalFetch;
        for (const key of Object.keys(process.env)) {
            if (!(key in savedEnv)) {
                delete process.env[key];
            }
        }
        Object.assign(process.env, savedEnv);
    }
});

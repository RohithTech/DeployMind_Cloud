import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mock } from "node:test";
import mongoose from "mongoose";

import app from "../server.js";
import {
    Project,
    PROJECT_VISIBILITIES,
    PROJECT_TYPES,
    PROJECT_STATUSES,
    NON_DELETED_PROJECT_STATUSES,
    PACKAGE_MANAGERS,
    normalizeProjectSlug
} from "../models/project.model.js";
import {
    validateCreateProjectInput,
    validateUpdateProjectInput,
    validateListProjectsQuery,
    validateProjectIdOrThrow,
    MAX_PROJECT_PAGE_SIZE
} from "../utils/projectValidation.utils.js";
import { createProjectService } from "../services/project.service.js";
import { buildZipBuffer, createInMemoryAuthAndProjectMocks } from "./testHelpers.js";

const makeJsonResponse = (status, data) => new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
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

const sendHttp = (baseUrl, pathName, { method = "GET", headers = {}, body = null } = {}) =>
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

const jsonRequest = (baseUrl, pathName, method, payload, headers = {}) => {
    const raw = JSON.stringify(payload);
    return sendHttp(baseUrl, pathName, {
        method,
        headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(raw)),
            ...headers
        },
        body: raw
    });
};

const buildMultipart = (fields = {}, fileField = null) => {
    const boundary = `----DeployMindProjBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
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

const buildReactViteZip = () => buildZipBuffer([
    {
        name: "package.json",
        content: JSON.stringify({
            name: "proj-test-app",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
            devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" }
        })
    },
    { name: "package-lock.json", content: "{}" },
    { name: "vite.config.js", content: "export default {};" },
    { name: "index.html", content: "<!doctype html><html><body><div id='root'></div></body></html>" },
    { name: "src/App.jsx", content: "export default function App() { return <h1>Hi</h1>; }" }
]);

test("Project schema: collection name, validation, enums, defaults, serialization, and partial unique indexes", async () => {
    assert.equal(Project.collection.collectionName, "projects");
    assert.deepEqual(PROJECT_VISIBILITIES, ["public", "private"]);
    assert.deepEqual(PROJECT_TYPES, ["static", "ssr", "backend", "fullstack", "other"]);
    assert.deepEqual(PROJECT_STATUSES, ["active", "repo_created", "upload_failed", "archived", "deleted"]);
    assert.deepEqual(NON_DELETED_PROJECT_STATUSES, ["active", "repo_created", "upload_failed", "archived"]);
    assert.deepEqual(PACKAGE_MANAGERS, ["npm", "yarn", "pnpm", "bun", "none"]);
    assert.equal(normalizeProjectSlug("  My React_App.Demo! "), "my-react-app-demo");

    // Verify indexes (partial unique indexes prevent null conflicts & deleted slug blocks)
    const indexes = Project.schema.indexes();
    const userSlugIdx = indexes.find(([spec]) => spec.userId === 1 && spec.slug === 1);
    assert.ok(userSlugIdx);
    assert.equal(userSlugIdx[1].unique, true);
    assert.deepEqual(userSlugIdx[1].partialFilterExpression, {
        status: { $in: ["active", "repo_created", "upload_failed", "archived"] }
    });

    const userCreatedIdx = indexes.find(([spec]) => spec.userId === 1 && spec.createdAt === -1);
    assert.ok(userCreatedIdx);

    const ghIdx = indexes.find(([spec]) => spec["github.repositoryId"] === 1);
    assert.ok(ghIdx);
    assert.equal(ghIdx[1].unique, true);
    assert.deepEqual(ghIdx[1].partialFilterExpression, { "github.repositoryId": { $type: "number" } });

    const renderIdx = indexes.find(([spec]) => spec["providers.render.serviceId"] === 1);
    assert.ok(renderIdx);
    assert.equal(renderIdx[1].unique, true);
    assert.deepEqual(renderIdx[1].partialFilterExpression, { "providers.render.serviceId": { $type: "string" } });

    const cfNameIdx = indexes.find(([spec]) => spec["providers.cloudflare.projectName"] === 1);
    assert.ok(cfNameIdx);
    assert.equal(cfNameIdx[1].unique, true);
    assert.deepEqual(cfNameIdx[1].partialFilterExpression, { "providers.cloudflare.projectName": { $type: "string" } });

    const cfIdIdx = indexes.find(([spec]) => spec["providers.cloudflare.projectId"] === 1);
    assert.ok(cfIdIdx);
    assert.equal(cfIdIdx[1].unique, true);
    assert.deepEqual(cfIdIdx[1].partialFilterExpression, { "providers.cloudflare.projectId": { $type: "string" } });

    // Valid document defaults & serialization
    const doc = new Project({
        userId: new mongoose.Types.ObjectId(),
        name: "  Demo Portfolio  ",
        slug: "demo-portfolio"
    });
    await doc.validate();
    assert.equal(doc.name, "Demo Portfolio");
    assert.equal(doc.visibility, "private");
    assert.equal(doc.status, "active");
    assert.equal(doc.deletedAt, null);
    assert.equal(typeof doc.github, "object");
    assert.ok(doc.github !== null);
    assert.equal(doc.github.repositoryId, null);
    assert.equal(typeof doc.providers.render, "object");
    assert.ok(doc.providers.render !== null);
    assert.equal(doc.providers.render.serviceId, null);
    assert.equal(typeof doc.providers.cloudflare, "object");
    assert.ok(doc.providers.cloudflare !== null);
    assert.equal(doc.providers.cloudflare.projectId, null);

    const serialized = doc.toJSON();
    assert.equal("__v" in serialized, false);

    // Invalid fields rejected by Mongoose validation
    const invalid = new Project({
        name: "",
        slug: "BAD SLUG!!",
        visibility: "secret",
        projectType: "desktop",
        status: "unknown",
        github: { repositoryId: -5 }
    });
    let validationErr = null;
    try {
        await invalid.validate();
    } catch (err) {
        validationErr = err;
    }
    assert.ok(validationErr.errors.userId);
    assert.ok(validationErr.errors.name);
    assert.ok(validationErr.errors.slug);
    assert.ok(validationErr.errors.visibility);
    assert.ok(validationErr.errors.projectType);
    assert.ok(validationErr.errors.status);
    assert.ok(validationErr.errors["github.repositoryId"]);
});

test("projectValidation: mass assignment, NoSQL injection, query bounds, and ObjectId guards", () => {
    const validCreate = validateCreateProjectInput({
        name: "  My React App  ",
        description: "  Portfolio site  ",
        visibility: "public",
        projectType: "static",
        buildConfig: {
            buildCommand: "npm run build",
            outputDir: "dist",
            packageManager: "npm"
        }
    });
    assert.equal(validCreate.name, "My React App");
    assert.equal(validCreate.slug, "my-react-app");
    assert.equal(validCreate.visibility, "public");

    // Mass assignment blocked
    for (const field of ["userId", "slug", "github", "providers", "status", "deletedAt", "repositoryId", "serviceId"]) {
        assert.throws(
            () => validateCreateProjectInput({ name: "safe-app", [field]: "hacked" }),
            (err) => err.status === 403 && err.code === "PROTECTED_FIELD_NOT_ALLOWED"
        );
        assert.throws(
            () => validateUpdateProjectInput({ [field]: "hacked" }),
            (err) => err.status === 403 && err.code === "PROTECTED_FIELD_NOT_ALLOWED"
        );
    }

    // NoSQL operator & dotted keys blocked
    assert.throws(
        () => validateCreateProjectInput({ name: "safe", buildConfig: { $ne: "" } }),
        (err) => err.code === "UNSAFE_INPUT_KEYS"
    );
    assert.throws(
        () => validateUpdateProjectInput({ "github.owner": "attacker" }),
        (err) => err.code === "UNSAFE_INPUT_KEYS"
    );

    // Dangerous build commands & path traversal blocked
    assert.throws(
        () => validateCreateProjectInput({ name: "safe", buildConfig: { buildCommand: "rm -rf /" } }),
        (err) => err.code === "INVALID_BUILD_CONFIGURATION"
    );
    assert.throws(
        () => validateCreateProjectInput({ name: "safe", buildConfig: { outputDir: "../../etc" } }),
        (err) => err.code === "INVALID_BUILD_CONFIGURATION"
    );

    // Pagination & query sanitization
    const q = validateListProjectsQuery({ page: "2", limit: "500", search: "react", sortBy: "updatedAt", sortOrder: "asc" });
    assert.equal(q.page, 2);
    assert.equal(q.limit, MAX_PROJECT_PAGE_SIZE);
    assert.equal(q.sortBy, "updatedAt");
    assert.equal(q.sortOrder, "asc");

    assert.throws(() => validateListProjectsQuery({ status: "deleted" }), (err) => err.code === "INVALID_STATUS_FILTER");
    assert.throws(() => validateListProjectsQuery({ sortBy: "userId" }), (err) => err.code === "INVALID_SORT_PARAMETER");

    // ObjectId validation
    assert.throws(() => validateProjectIdOrThrow("not-an-id"), (err) => err.code === "INVALID_PROJECT_ID");
    assert.throws(() => validateProjectIdOrThrow("123456789012"), (err) => err.code === "INVALID_PROJECT_ID");
});

test("HTTP Project CRUD: create, list, filter/search/paginate, get, update, soft delete, ownership, and RBAC", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createAdmin: true, createClient: true });
    const userB = auth.createTestUser({ role: "client", name: "User B" });
    const server = await startLocalServer();

    try {
        // 1. Unauthenticated requests blocked with 401
        assert.equal((await sendHttp(server.baseUrl, "/api/projects")).status, 401);
        assert.equal((await jsonRequest(server.baseUrl, "/api/projects", "POST", { name: "x" })).status, 401);

        // 2. Create project (User A)
        const createRes = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            {
                name: "React Portfolio",
                description: "Personal site",
                visibility: "private",
                detectedFramework: "React + Vite",
                language: "JavaScript",
                projectType: "static",
                buildConfig: {
                    buildCommand: "npm run build",
                    outputDir: "dist",
                    packageManager: "npm"
                }
            },
            auth.client.authHeader
        );
        assert.equal(createRes.status, 201);
        assert.equal(createRes.json.success, true);
        assert.equal(createRes.json.project.slug, "react-portfolio");
        assert.equal(createRes.json.project.userId, auth.client.id);
        const projId = createRes.json.project.id;

        // 3. Duplicate normalized slug rejected (409)
        const dupRes = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "react-portfolio" },
            auth.client.authHeader
        );
        assert.equal(dupRes.status, 409);
        assert.equal(dupRes.json.code, "DUPLICATE_PROJECT_SLUG");

        // 4. Same slug allowed for different user (User B)
        const userBCreate = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "React Portfolio", detectedFramework: "HTML/CSS/JS" },
            userB.authHeader
        );
        assert.equal(userBCreate.status, 201);

        // 5. Create second project for User A to test listing/filtering/pagination/sort
        await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "Vue Dashboard", detectedFramework: "Vue + Vite", projectType: "static" },
            auth.client.authHeader
        );

        const listRes = await sendHttp(server.baseUrl, "/api/projects?search=react&framework=React%20%2B%20Vite&limit=1", {
            headers: auth.client.authHeader
        });
        assert.equal(listRes.status, 200);
        assert.equal(listRes.json.projects.length, 1);
        assert.equal(listRes.json.projects[0].id, projId);
        assert.equal(listRes.json.pagination.total, 1);

        // Regex special characters in search are safely escaped
        const regexSearch = await sendHttp(server.baseUrl, "/api/projects?search=.*%28%5B", {
            headers: auth.client.authHeader
        });
        assert.equal(regexSearch.status, 200);
        assert.equal(regexSearch.json.projects.length, 0);

        // 6. Invalid ObjectId -> 400; Not found -> 404
        assert.equal(
            (await sendHttp(server.baseUrl, "/api/projects/invalid-id", { headers: auth.client.authHeader })).status,
            400
        );
        assert.equal(
            (await sendHttp(server.baseUrl, `/api/projects/${new mongoose.Types.ObjectId()}`, { headers: auth.client.authHeader })).status,
            404
        );

        // 7. Cross-user ownership enforcement (User B cannot GET/PATCH/DELETE User A's project)
        assert.equal(
            (await sendHttp(server.baseUrl, `/api/projects/${projId}`, { headers: userB.authHeader })).status,
            403
        );
        assert.equal(
            (await jsonRequest(server.baseUrl, `/api/projects/${projId}`, "PATCH", { description: "Hijack" }, userB.authHeader)).status,
            403
        );
        assert.equal(
            (await sendHttp(server.baseUrl, `/api/projects/${projId}`, { method: "DELETE", headers: userB.authHeader })).status,
            403
        );

        // 8. Admin can read User A's project
        const adminGet = await sendHttp(server.baseUrl, `/api/projects/${projId}`, {
            headers: auth.admin.authHeader
        });
        assert.equal(adminGet.status, 200);
        assert.equal(adminGet.json.project.id, projId);

        // 9. Mass assignment blocked on PATCH
        const massAssign = await jsonRequest(
            server.baseUrl,
            `/api/projects/${projId}`,
            "PATCH",
            { userId: userB.id },
            auth.client.authHeader
        );
        assert.equal(massAssign.status, 403);
        assert.equal(massAssign.json.code, "PROTECTED_FIELD_NOT_ALLOWED");

        // 10. Partial buildConfig update preserves unrelated buildConfig fields
        const patchRes = await jsonRequest(
            server.baseUrl,
            `/api/projects/${projId}`,
            "PATCH",
            { description: "Updated description", buildConfig: { runtimeVersion: "20" } },
            auth.client.authHeader
        );
        assert.equal(patchRes.status, 200);
        assert.equal(patchRes.json.project.description, "Updated description");
        assert.equal(patchRes.json.project.buildConfig.buildCommand, "npm run build");
        assert.equal(patchRes.json.project.buildConfig.outputDir, "dist");
        assert.equal(patchRes.json.project.buildConfig.runtimeVersion, "20");

        // 11. Soft delete marks deleted + deletedAt, excludes from list/get, allows re-creating same slug
        const delRes = await sendHttp(server.baseUrl, `/api/projects/${projId}`, {
            method: "DELETE",
            headers: auth.client.authHeader
        });
        assert.equal(delRes.status, 200);
        assert.equal(delRes.json.project.status, "deleted");
        assert.equal(delRes.json.project.archived, true);
        assert.equal(auth.deletedProjects.length, 1);
        assert.ok(auth.deletedProjects[0].deletedAt);

        const afterDelList = await sendHttp(server.baseUrl, "/api/projects", { headers: auth.client.authHeader });
        assert.equal(afterDelList.json.projects.some((p) => p.id === projId), false);
        assert.equal(
            (await sendHttp(server.baseUrl, `/api/projects/${projId}`, { headers: auth.client.authHeader })).status,
            404
        );

        const recreateRes = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "React Portfolio" },
            auth.client.authHeader
        );
        assert.equal(recreateRes.status, 201);
        assert.notEqual(recreateRes.json.project.id, projId);
    } finally {
        await server.close();
        auth.restore();
    }
});

test("GitHub, Render, Cloudflare persistence, cross-user protection, untracked repo guard, and redeploy SHA update", async () => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.GITHUB_TOKEN = "ghp_mockprojtests1234567890abcdef";
    process.env.GITHUB_ORG = "deploymind-test-org";
    process.env.RENDER_API_KEY = "rnd_mock_proj";
    process.env.RENDER_OWNER_ID = "tea-proj";
    process.env.RENDER_ENVIRONMENT_ID = "env-proj";
    process.env.RENDER_API_URL = "https://api.render.com/v1";
    process.env.CLOUDFLARE_ACCOUNT_ID = "cf-acc-proj";
    process.env.CLOUDFLARE_API_TOKEN = "cf-tok-proj";
    process.env.CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4";

    const auth = createInMemoryAuthAndProjectMocks({ createAdmin: true, createClient: true });
    const userB = auth.createTestUser({ role: "client", name: "User B" });
    const repos = new Map([
        ["untracked-org-repo", { id: 9999, name: "untracked-org-repo", full_name: "deploymind-test-org/untracked-org-repo", owner: { login: "deploymind-test-org" }, default_branch: "main", private: true, html_url: "https://github.com/deploymind-test-org/untracked-org-repo" }]
    ]);
    let commitSeq = 0;

    globalThis.fetch = async (url, init = {}) => {
        const parsed = new URL(String(url));
        const method = (init.method || "GET").toUpperCase();
        const pathname = parsed.pathname;

        if (parsed.hostname === "api.github.com") {
            if (pathname === "/orgs/deploymind-test-org/repos" && method === "GET") {
                return makeJsonResponse(200, [...repos.values()]);
            }
            if (pathname === "/orgs/deploymind-test-org/repos" && method === "POST") {
                const body = JSON.parse(init.body);
                const r = {
                    id: 1000 + repos.size,
                    name: body.name,
                    full_name: `deploymind-test-org/${body.name}`,
                    owner: { login: "deploymind-test-org" },
                    html_url: `https://github.com/deploymind-test-org/${body.name}`,
                    default_branch: "main",
                    private: Boolean(body.private)
                };
                repos.set(body.name, r);
                return makeJsonResponse(201, r);
            }
            const repoGet = pathname.match(/^\/repos\/deploymind-test-org\/([^/]+)$/);
            if (repoGet && method === "GET") {
                const r = repos.get(decodeURIComponent(repoGet[1]));
                return r ? makeJsonResponse(200, r) : makeJsonResponse(404, { message: "Not Found" });
            }
            if (/\/git\/ref\/heads\/.+/.test(pathname)) return makeJsonResponse(200, { object: { sha: "base0" } });
            if (/\/git\/commits\/.+/.test(pathname)) return makeJsonResponse(200, { tree: { sha: "tree0" } });
            if (pathname.endsWith("/git/blobs")) return makeJsonResponse(201, { sha: "blob0" });
            if (pathname.endsWith("/git/trees")) return makeJsonResponse(201, { sha: "tree1" });
            if (pathname.endsWith("/git/commits") && method === "POST") {
                commitSeq += 1;
                return makeJsonResponse(201, { sha: `commitsha00000000000000000000000000000${commitSeq}` });
            }
            if (/\/git\/refs\/heads\/.+/.test(pathname) && method === "PATCH") {
                return makeJsonResponse(200, { object: { sha: `commitsha00000000000000000000000000000${commitSeq}` } });
            }
        }

        if (parsed.hostname === "api.render.com") {
            if (pathname === "/v1/services" && method === "POST") {
                const body = JSON.parse(init.body);
                return makeJsonResponse(201, {
                    service: {
                        id: "srv-usera123",
                        name: body.name,
                        ownerId: "tea-proj",
                        environmentId: "env-proj",
                        type: "static_site",
                        repo: body.repo,
                        branch: body.branch,
                        serviceDetails: { url: `https://${body.name}.onrender.com` }
                    },
                    deployId: "dep-usera123"
                });
            }
            if (pathname === "/v1/services/srv-usera123" && method === "GET") {
                return makeJsonResponse(200, {
                    id: "srv-usera123",
                    name: "usera-render-app",
                    ownerId: "tea-proj",
                    environmentId: "env-proj",
                    type: "static_site",
                    repo: "https://github.com/deploymind-test-org/usera-render-app",
                    branch: "main",
                    serviceDetails: { url: "https://usera-render-app.onrender.com" }
                });
            }
            if (pathname.endsWith("/deploys") && method === "POST") {
                return makeJsonResponse(201, { id: "dep-usera124", status: "queued" });
            }
            if (pathname.includes("/deploys/")) {
                return makeJsonResponse(200, { id: "dep-usera123", status: "live" });
            }
            if (pathname === "/v1/logs") {
                return makeJsonResponse(200, { logs: [], hasMore: false });
            }
        }

        if (parsed.hostname === "api.cloudflare.com") {
            if (pathname.endsWith("/pages/projects/usera-render-app") && method === "GET") {
                return makeJsonResponse(404, { success: false, errors: [{ code: 8000007, message: "Not found" }] });
            }
            if (pathname.endsWith("/pages/projects") && method === "POST") {
                const body = JSON.parse(init.body);
                return makeJsonResponse(200, {
                    success: true,
                    result: {
                        id: "cf-proj-usera",
                        name: body.name,
                        subdomain: `${body.name}.pages.dev`,
                        domains: [`${body.name}.pages.dev`],
                        production_branch: body.production_branch,
                        source: body.source,
                        build_config: body.build_config,
                        latest_deployment: null
                    }
                });
            }
            if (pathname.endsWith("/deployments") && method === "GET") {
                return makeJsonResponse(200, { success: true, result: [] });
            }
            if (pathname.endsWith("/deployments") && method === "POST") {
                return makeJsonResponse(200, {
                    success: true,
                    result: { id: "cfdep-usera1", project_name: "usera-render-app", url: "https://cfdep.usera-render-app.pages.dev", latest_stage: { name: "deploy", status: "success" } }
                });
            }
            if (pathname.includes("/deployments/")) {
                return makeJsonResponse(200, {
                    success: true,
                    result: { id: "cfdep-usera1", project_name: "usera-render-app", url: "https://cfdep.usera-render-app.pages.dev", latest_stage: { name: "deploy", status: "success" } }
                });
            }
        }

        throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    const server = await startLocalServer();
    try {
        const zip = buildReactViteZip();

        // 1. User A uploads ZIP once -> creates 1 Project + 1 GitHub repo, NO cloud deploy triggered!
        let renderCreateCalls = 0;
        let cfCreateCalls = 0;
        const origFetchInner = globalThis.fetch;
        globalThis.fetch = async (url, init = {}) => {
            const parsed = new URL(String(url));
            const method = (init.method || "GET").toUpperCase();
            if (parsed.hostname === "api.render.com" && parsed.pathname === "/v1/services" && method === "POST") {
                renderCreateCalls += 1;
            }
            if (parsed.hostname === "api.cloudflare.com" && parsed.pathname.endsWith("/pages/projects") && method === "POST") {
                cfCreateCalls += 1;
                const body = JSON.parse(init.body);
                assert.equal(body.source.config.deployments_enabled, false);
                assert.equal(body.source.config.production_deployments_enabled, false);
                assert.equal(body.source.config.preview_deployment_setting, "none");
            }
            return origFetchInner(url, init);
        };

        const uploadForm = buildMultipart(
            { name: "usera-render-app", visibility: "private" },
            { fieldName: "file", filename: "app.zip", buffer: zip }
        );
        const uploadRes = await sendHttp(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...uploadForm.headers },
            body: uploadForm.body
        });
        assert.equal(uploadRes.status, 201);
        assert.equal(renderCreateCalls, 0);
        assert.equal(cfCreateCalls, 0);
        const rndProjectId = uploadRes.json.projectId;
        assert.ok(rndProjectId);
        assert.equal(uploadRes.json.detectedFramework, "React + Vite");
        const repoCountAfterUpload = repos.size;
        const projectCountAfterUpload = auth.projects.length;

        // 1b. Deploy SAME projectId to Render (JSON, no ZIP!)
        const rndRes = await jsonRequest(
            server.baseUrl,
            "/api/projects/render/deploy",
            "POST",
            { projectId: rndProjectId },
            auth.client.authHeader
        );
        assert.equal(rndRes.status, 202);
        assert.equal(rndRes.json.projectId, rndProjectId);
        assert.equal(rndRes.json.reusedService, false);
        assert.equal(repos.size, repoCountAfterUpload);
        assert.equal(auth.projects.length, projectCountAfterUpload);

        const storedRnd = auth.projects.find((p) => String(p._id) === rndProjectId);
        assert.equal(storedRnd.github.name, "usera-render-app");
        assert.ok(storedRnd.github.lastCommitSha);
        assert.equal(storedRnd.providers.render.serviceId, "srv-usera123");
        assert.equal(storedRnd.providers.render.liveUrl, "https://usera-render-app.onrender.com");
        assert.equal(storedRnd.detectedFramework, "React + Vite");
        const firstSha = storedRnd.github.lastCommitSha;

        // 2. User A redeploys -> updates lastCommitSha on SAME Project record (no duplicate project!)
        const projectCountBefore = auth.projects.length;
        const redeployForm = buildMultipart({}, { fieldName: "file", filename: "app-v2.zip", buffer: zip });
        const redeployRes = await sendHttp(server.baseUrl, "/api/projects/render/srv-usera123/redeploy", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...redeployForm.headers },
            body: redeployForm.body
        });
        assert.equal(redeployRes.status, 202);
        assert.equal(redeployRes.json.projectId, rndProjectId);
        assert.equal(auth.projects.length, projectCountBefore);
        const updatedRnd = auth.projects.find((p) => String(p._id) === rndProjectId);
        assert.notEqual(updatedRnd.github.lastCommitSha, firstSha);

        // 3. User B is blocked from User A's GitHub repo, Render service & Project-ID deploy (403)
        assert.equal(
            (await jsonRequest(server.baseUrl, "/api/projects/render/deploy", "POST", { projectId: rndProjectId }, userB.authHeader)).status,
            403
        );
        assert.equal(
            (await sendHttp(server.baseUrl, "/api/github/repos/usera-render-app", { headers: userB.authHeader })).status,
            403
        );
        assert.equal(
            (await sendHttp(server.baseUrl, "/api/projects/render/srv-usera123/details", { headers: userB.authHeader })).status,
            403
        );
        assert.equal(
            (await sendHttp(server.baseUrl, "/api/projects/render/srv-usera123/retry", { method: "POST", headers: userB.authHeader })).status,
            403
        );

        // 4. User B cannot claim User A's repo name on upload (403 before calling GitHub!)
        const hijackForm = buildMultipart(
            { name: "usera-render-app" },
            { fieldName: "file", filename: "app.zip", buffer: zip }
        );
        const hijackRes = await sendHttp(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...userB.authHeader, ...hijackForm.headers },
            body: hijackForm.body
        });
        assert.equal(hijackRes.status, 403);
        assert.equal(hijackRes.json.code, "REPOSITORY_OWNERSHIP_CONFLICT");

        // 5. Ordinary user cannot claim/auto-import untracked org repo via /api/github/create-repo
        const claimUntracked = await jsonRequest(
            server.baseUrl,
            "/api/github/create-repo",
            "POST",
            { name: "untracked-org-repo" },
            auth.client.authHeader
        );
        assert.equal(claimUntracked.status, 403);
        assert.equal(claimUntracked.json.code, "REPOSITORY_ACCESS_DENIED");

        // 6. Ordinary user's /api/github/repos only lists their own tracked repos
        const listA = await sendHttp(server.baseUrl, "/api/github/repos", { headers: auth.client.authHeader });
        assert.equal(listA.status, 200);
        assert.deepEqual(listA.json.repositories.map((r) => r.name), ["usera-render-app"]);

        const listB = await sendHttp(server.baseUrl, "/api/github/repos", { headers: userB.authHeader });
        assert.equal(listB.status, 200);
        assert.equal(listB.json.count, 0);

        const listAdmin = await sendHttp(server.baseUrl, "/api/github/repos", { headers: auth.admin.authHeader });
        assert.equal(listAdmin.status, 200);
        assert.equal(listAdmin.json.count, 2);

        // 7. Multi-provider: deploy SAME Project ID (usera-render-app) to Cloudflare Pages!
        const multiCfRes = await jsonRequest(
            server.baseUrl,
            "/api/projects/cloudflare/deploy",
            "POST",
            { projectId: rndProjectId, wait: false },
            auth.client.authHeader
        );
        assert.equal(multiCfRes.status, 201, JSON.stringify(multiCfRes.json));
        assert.equal(multiCfRes.json.projectId, rndProjectId);
        assert.equal(repos.size, repoCountAfterUpload);
        assert.equal(auth.projects.length, projectCountAfterUpload);
        const bothProviders = auth.projects.find((p) => String(p._id) === rndProjectId);
        assert.equal(bothProviders.providers.render.serviceId, "srv-usera123");
        assert.equal(bothProviders.providers.cloudflare.projectId, "cf-proj-usera");
        assert.equal(bothProviders.providers.cloudflare.projectName, "usera-render-app");
        assert.equal(renderCreateCalls, 1);
        assert.equal(cfCreateCalls, 1);

        assert.equal(
            (await sendHttp(server.baseUrl, "/api/projects/cloudflare/usera-render-app/details", { headers: userB.authHeader })).status,
            403
        );

        // 8. Incomplete upload (no github metadata / no lastCommitSha) cannot be deployed
        const draftRes = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "draft-no-upload", detectedFramework: "React + Vite", buildConfig: { buildCommand: "npm run build", outputDir: "dist" } },
            auth.client.authHeader
        );
        assert.equal(draftRes.status, 201);
        const draftDeploy = await jsonRequest(
            server.baseUrl,
            "/api/projects/render/deploy",
            "POST",
            { projectId: draftRes.json.project.id },
            auth.client.authHeader
        );
        assert.equal(draftDeploy.status, 400);
        assert.equal(draftDeploy.json.code, "MISSING_GITHUB_METADATA");

        const rawDraft = auth.projects.find((p) => String(p._id) === draftRes.json.project.id);
        rawDraft.github = { repositoryId: 55555, owner: "deploymind-test-org", name: "draft-no-upload", repositoryUrl: "https://github.com/deploymind-test-org/draft-no-upload", defaultBranch: "main", lastCommitSha: null };
        rawDraft.status = "repo_created";
        const incompleteDeploy = await jsonRequest(
            server.baseUrl,
            "/api/projects/cloudflare/deploy",
            "POST",
            { projectId: draftRes.json.project.id },
            auth.client.authHeader
        );
        assert.equal(incompleteDeploy.status, 409);
        assert.equal(incompleteDeploy.json.code, "INCOMPLETE_SOURCE_UPLOAD");

        // 9. Missing buildConfig cannot deploy (never guesses build commands or triggers AI)
        const noCfg = await jsonRequest(
            server.baseUrl,
            "/api/projects",
            "POST",
            { name: "missing-cfg-app" },
            auth.client.authHeader
        );
        const rawNoCfg = auth.projects.find((p) => String(p._id) === noCfg.json.project.id);
        rawNoCfg.github = { repositoryId: 66666, owner: "deploymind-test-org", name: "missing-cfg-app", repositoryUrl: "https://github.com/deploymind-test-org/missing-cfg-app", defaultBranch: "main", lastCommitSha: "abc123def456" };
        rawNoCfg.status = "active";
        repos.set("missing-cfg-app", { id: 66666, name: "missing-cfg-app", owner: { login: "deploymind-test-org" }, default_branch: "main", private: true });
        const noCfgDeploy = await jsonRequest(
            server.baseUrl,
            "/api/projects/render/deploy",
            "POST",
            { projectId: noCfg.json.project.id },
            auth.client.authHeader
        );
        assert.equal(noCfgDeploy.status, 400);
        assert.equal(noCfgDeploy.json.code, "MISSING_BUILD_CONFIGURATION");

        globalThis.fetch = origFetchInner;
    } finally {
        await server.close();
        auth.restore();
        globalThis.fetch = origFetch;
        for (const k of Object.keys(process.env)) {
            if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
    }
});

test("project.service: E11000 duplicate mapping and uncertain external-success DB failure reporting", async () => {
    const userId = String(new mongoose.Types.ObjectId());
    const projectId = String(new mongoose.Types.ObjectId());

    const stubExisting = () => ({
        lean: async () => ({
            _id: projectId,
            userId,
            name: "app",
            slug: "app",
            github: null,
            providers: { render: null, cloudflare: null },
            buildConfig: {},
            status: "active"
        })
    });

    const dupRepoSvc = createProjectService({
        ProjectModel: {
            findOne: stubExisting,
            findOneAndUpdate: () => ({
                lean: async () => {
                    const err = new Error("duplicate");
                    err.code = 11000;
                    err.keyPattern = { "github.repositoryId": 1 };
                    throw err;
                }
            })
        }
    });

    await assert.rejects(
        () => dupRepoSvc.persistGitHubRepository({
            projectId,
            userId,
            repoResult: { repositoryId: 1234, owner: "org", name: "app", url: "https://github.com/org/app" }
        }),
        (err) => err.status === 409 && err.code === "DUPLICATE_GITHUB_REPOSITORY"
    );

    const dbDownSvc = createProjectService({
        ProjectModel: {
            findOne: stubExisting,
            findOneAndUpdate: () => ({
                lean: async () => {
                    throw new Error("MongoNetworkError: connection lost");
                }
            })
        }
    });

    await assert.rejects(
        () => dbDownSvc.persistGitHubRepository({
            projectId,
            userId,
            repoResult: { repositoryId: 5678, owner: "org", name: "app", url: "https://github.com/org/app" }
        }),
        (err) => err.status === 503
            && err.code === "DATABASE_PERSISTENCE_UNCERTAIN"
            && err.details.reconciliationRequired === true
            && err.details.externalResourceCreated === true
    );

    const dupRenderSvc = createProjectService({
        ProjectModel: {
            findOne: stubExisting,
            findOneAndUpdate: () => ({
                lean: async () => {
                    const err = new Error("duplicate");
                    err.code = 11000;
                    err.keyPattern = { "providers.render.serviceId": 1 };
                    throw err;
                }
            })
        }
    });
    await assert.rejects(
        () => dupRenderSvc.persistRenderProvider({ projectId, userId, serviceId: "srv-dup123" }),
        (err) => err.status === 409 && err.code === "DUPLICATE_RENDER_SERVICE"
    );
});

test("POST /api/projects/upload: DB failure after GitHub creation reports uncertain outcome and cleans up temp files", async () => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.GITHUB_TOKEN = "ghp_mockuncertain1234567890abcdef";
    process.env.GITHUB_ORG = "deploymind-test-org";

    const auth = createInMemoryAuthAndProjectMocks({ createClient: true });
    // Restore the helper's findOneAndUpdate mock and install a failing one
    Project.findOneAndUpdate.mock.restore();
    const dbFailMock = mock.method(Project, "findOneAndUpdate", () => ({
        lean: async () => {
            throw new Error("MongoNetworkError: Atlas write timeout");
        }
    }));

    globalThis.fetch = async (url, init = {}) => {
        const parsed = new URL(String(url));
        const method = (init.method || "GET").toUpperCase();
        if (parsed.hostname === "api.github.com") {
            if (parsed.pathname === "/repos/deploymind-test-org/uncertain-repo" && method === "GET") {
                return makeJsonResponse(404, { message: "Not Found" });
            }
            if (parsed.pathname === "/orgs/deploymind-test-org/repos" && method === "POST") {
                return makeJsonResponse(201, {
                    id: 4242,
                    name: "uncertain-repo",
                    full_name: "deploymind-test-org/uncertain-repo",
                    owner: { login: "deploymind-test-org" },
                    html_url: "https://github.com/deploymind-test-org/uncertain-repo",
                    default_branch: "main",
                    private: true
                });
            }
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    const server = await startLocalServer();
    try {
        const zip = buildReactViteZip();
        const form = buildMultipart(
            { name: "uncertain-repo" },
            { fieldName: "file", filename: "app.zip", buffer: zip }
        );
        const res = await sendHttp(server.baseUrl, "/api/projects/upload", {
            method: "POST",
            headers: { ...auth.client.authHeader, ...form.headers },
            body: form.body
        });
        assert.equal(res.status, 503);
        assert.equal(res.json.code, "DATABASE_PERSISTENCE_UNCERTAIN");
        assert.equal(res.json.repositoryPreserved, true);
        assert.equal(res.json.repositoryId, 4242);
        assert.equal(res.json.details.reconciliationRequired, true);
        assert.ok(res.json.retryToken);
    } finally {
        await server.close();
        dbFailMock.mock.restore();
        auth.restore();
        globalThis.fetch = origFetch;
        for (const k of Object.keys(process.env)) {
            if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
    }
});

test("Regression: PathNotViable (code 28) on null embedded docs, recovery reuse, and retryToken ownership", async () => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.GITHUB_TOKEN = "ghp_mockrecovery1234567890abcdef";
    process.env.GITHUB_ORG = "DeployMindCloud";

    const auth = createInMemoryAuthAndProjectMocks({ createClient: true });
    const userB = auth.createTestUser({ role: "client", name: "User B" });
    const svc = createProjectService();

    try {
        // 1. Confirm mock strictly rejects raw dot-notation into github: null (matches real MongoDB code 28)
        const reserved = await svc.reserveProjectForUploadOrDeploy({
            userId: auth.client.id,
            name: "deploymind-upload-test-01",
            visibility: "public"
        });
        // Simulate legacy document where `github` was explicitly stored as null
        const targetProj = auth.projects.find((p) => String(p._id) === String(reserved.project.id));
        if (targetProj) targetProj.github = null;

        await assert.rejects(
            () => Project.findOneAndUpdate(
                { _id: new mongoose.Types.ObjectId(reserved.project.id) },
                { $set: { "github.repositoryId": 1503296030 } },
                { returnDocument: "after" }
            ).lean(),
            (err) => err.code === 28 && /Cannot create field 'repositoryId' in element \{github: null\}/.test(err.message)
        );

        // 2. persistGitHubCommit rejects safely when github is still null
        await assert.rejects(
            () => svc.persistGitHubCommit({
                projectId: reserved.project.id,
                userId: auth.client.id,
                commitSha: "abc123"
            }),
            (err) => err.status === 503 && err.code === "DATABASE_PERSISTENCE_UNCERTAIN"
        );

        // 3. persistRenderProvider & persistCloudflareProvider work cleanly even when providers is null
        const rawProject = auth.projects.find((p) => String(p._id) === reserved.project.id);
        rawProject.providers = null;
        const withRender = await svc.persistRenderProvider({
            projectId: reserved.project.id,
            userId: auth.client.id,
            serviceId: "srv-nulltest1",
            serviceName: "deploymind-upload-test-01",
            liveUrl: "https://deploymind-upload-test-01.onrender.com"
        });
        assert.equal(withRender.providers.render.serviceId, "srv-nulltest1");
        assert.equal(withRender.providers.cloudflare, null);

        const withCf = await svc.persistCloudflareProvider({
            projectId: reserved.project.id,
            userId: auth.client.id,
            cfProjectId: "cf-nulltest1",
            cfProjectName: "deploymind-upload-test-01",
            liveUrl: "https://deploymind-upload-test-01.pages.dev"
        });
        assert.equal(withCf.providers.render.serviceId, "srv-nulltest1");
        assert.equal(withCf.providers.cloudflare.projectId, "cf-nulltest1");

        // 4. Recovery workflow via POST /api/projects/upload reuses existing repo 1503296030 (no POST /repos!)
        const { createRetryToken } = await import("../services/github.service.js");
        let createRepoCalled = false;
        globalThis.fetch = async (url, init = {}) => {
            const parsed = new URL(String(url));
            const method = (init.method || "GET").toUpperCase();
            if (parsed.hostname === "api.github.com") {
                if (parsed.pathname === "/orgs/DeployMindCloud/repos" && method === "POST") {
                    createRepoCalled = true;
                    return makeJsonResponse(201, { id: 9999999 });
                }
                if (parsed.pathname === "/repos/DeployMindCloud/deploymind-upload-test-01" && method === "GET") {
                    return makeJsonResponse(200, {
                        id: 1503296030,
                        name: "deploymind-upload-test-01",
                        full_name: "DeployMindCloud/deploymind-upload-test-01",
                        owner: { login: "DeployMindCloud" },
                        html_url: "https://github.com/DeployMindCloud/deploymind-upload-test-01",
                        default_branch: "main",
                        private: false,
                        visibility: "public"
                    });
                }
                if (/\/git\/ref\/heads\/.+/.test(parsed.pathname)) return makeJsonResponse(200, { object: { sha: "base1" } });
                if (/\/git\/commits\/.+/.test(parsed.pathname)) return makeJsonResponse(200, { tree: { sha: "tree0" } });
                if (parsed.pathname.endsWith("/git/blobs")) return makeJsonResponse(201, { sha: "blob1" });
                if (parsed.pathname.endsWith("/git/trees")) return makeJsonResponse(201, { sha: "tree1" });
                if (parsed.pathname.endsWith("/git/commits")) return makeJsonResponse(201, { sha: "recoveredcommitsha1" });
                if (/\/git\/refs\/heads\/.+/.test(parsed.pathname) && method === "PATCH") {
                    return makeJsonResponse(200, { object: { sha: "recoveredcommitsha1" } });
                }
            }
            throw new Error(`Unexpected fetch: ${method} ${url}`);
        };

        const boundRetryToken = createRetryToken({
            org: "DeployMindCloud",
            name: "deploymind-upload-test-01",
            repositoryId: 1503296030,
            projectId: reserved.project.id,
            userId: auth.client.id,
            issuedAt: Date.now()
        });

        const server = await startLocalServer();
        try {
            const zip = buildReactViteZip();

            // 4a. User B cannot replay User A's retryToken
            const unauthorizedForm = buildMultipart(
                { name: "deploymind-upload-test-01", visibility: "public", retryToken: boundRetryToken },
                { fieldName: "file", filename: "react-counter-test.zip", buffer: zip }
            );
            const unauthorizedRes = await sendHttp(server.baseUrl, "/api/projects/upload", {
                method: "POST",
                headers: { ...userB.authHeader, ...unauthorizedForm.headers },
                body: unauthorizedForm.body
            });
            assert.equal(unauthorizedRes.status, 403);
            assert.equal(unauthorizedRes.json.code, "RETRY_OWNERSHIP_MISMATCH");

            // 4b. User A recovers projectId + existing repo 1503296030 cleanly
            const recoverForm = buildMultipart(
                {
                    name: "deploymind-upload-test-01",
                    visibility: "public",
                    projectId: reserved.project.id,
                    retryToken: boundRetryToken
                },
                { fieldName: "file", filename: "react-counter-test.zip", buffer: zip }
            );
            const recoverRes = await sendHttp(server.baseUrl, "/api/projects/upload", {
                method: "POST",
                headers: { ...auth.client.authHeader, ...recoverForm.headers },
                body: recoverForm.body
            });
            assert.equal(recoverRes.status, 200, JSON.stringify(recoverRes.json));
            assert.equal(recoverRes.json.success, true);
            assert.equal(recoverRes.json.projectId, reserved.project.id);
            assert.equal(recoverRes.json.repositoryId, 1503296030);
            assert.equal(recoverRes.json.repositoryCreationStatus, "reused");
            assert.equal(recoverRes.json.commitSha, "recoveredcommitsha1");
            assert.equal(recoverRes.json.uploadStatus, "completed");
            assert.equal(createRepoCalled, false);

            // 5. Re-persisting GitHub metadata preserves existing lastCommitSha
            const afterReuse = await svc.persistGitHubRepository({
                projectId: reserved.project.id,
                userId: auth.client.id,
                repoResult: {
                    repositoryId: 1503296030,
                    owner: "DeployMindCloud",
                    name: "deploymind-upload-test-01",
                    url: "https://github.com/DeployMindCloud/deploymind-upload-test-01",
                    defaultBranch: "main",
                    visibility: "public"
                },
                status: "active"
            });
            assert.equal(afterReuse.github.lastCommitSha, "recoveredcommitsha1");
        } finally {
            await server.close();
        }
    } finally {
        auth.restore();
        globalThis.fetch = origFetch;
        for (const k of Object.keys(process.env)) {
            if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
    }
});

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import app from "../server.js";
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

test("HTTP integration: POST /api/rulebased/analyze, /api/projects/analyze & /api/rulebased/analyze-error", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createClient: true });
    const server = await startTestServer();
    try {
        // 1. Nested React + Vite ZIP upload
        const zipBuf = buildZipBuffer([
            {
                name: "nested-counter/",
                content: ""
            },
            {
                name: "nested-counter/package.json",
                content: JSON.stringify({
                    name: "counter-app",
                    scripts: { build: "vite build" },
                    dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
                    devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" }
                })
            },
            {
                name: "nested-counter/package-lock.json",
                content: "{}"
            },
            {
                name: "nested-counter/vite.config.js",
                content: "export default { build: { outDir: 'custom-dist' } };"
            },
            {
                name: "nested-counter/index.html",
                content: "<!doctype html><html><body><div id='root'></div></body></html>"
            },
            {
                name: "nested-counter/src/App.jsx",
                content: "export default function App() { return <div>Counter</div>; }"
            }
        ]);

        const form = new FormData();
        form.append("file", new Blob([zipBuf], { type: "application/zip" }), "counter.zip");

        const res = await fetch(`${server.baseUrl}/api/rulebased/analyze`, {
            method: "POST",
            headers: auth.client.authHeader,
            body: form
        });
        const body = await res.json();

        assert.equal(res.status, 200);
        assert.equal(body.success, true);
        assert.equal(body.analysisMethod, "rule-based");
        assert.equal(body.aiUsed, false);
        assert.equal(body.fallbackTriggered, false);
        assert.equal(body.framework, "React + Vite");
        assert.equal(body.configuration.outputDir, "custom-dist");
        assert.equal(body.configuration.installCommand, "npm ci");
        assert.equal(body.deploymentStatus, "not_deployed");
        assert.ok(Array.isArray(body.analysisLogs));

        // 2. Conflicting lockfiles via /api/projects/analyze returns 400 without calling AI
        const conflictZip = buildZipBuffer([
            {
                name: "package.json",
                content: JSON.stringify({
                    name: "conflict-app",
                    scripts: { build: "vite build" },
                    dependencies: { react: "^18.0.0" },
                    devDependencies: { vite: "^5.0.0" }
                })
            },
            { name: "package-lock.json", content: "{}" },
            { name: "yarn.lock", content: "# yarn" }
        ]);
        const conflictForm = new FormData();
        conflictForm.append("file", new Blob([conflictZip], { type: "application/zip" }), "conflict.zip");

        const conflictRes = await fetch(`${server.baseUrl}/api/projects/analyze`, {
            method: "POST",
            headers: auth.client.authHeader,
            body: conflictForm
        });
        const conflictBody = await conflictRes.json();

        assert.equal(conflictRes.status, 400);
        assert.equal(conflictBody.success, false);
        assert.equal(conflictBody.code, "CONFLICTING_LOCKFILES");

        // 3. Error analyzer endpoint POST /api/rulebased/analyze-error
        const errRes = await fetch(`${server.baseUrl}/api/rulebased/analyze-error`, {
            method: "POST",
            headers: { ...auth.client.authHeader, "Content-Type": "application/json" },
            body: JSON.stringify({
                error: "npm ERR! code ERESOLVE unable to resolve dependency tree",
                allowAiFallback: false
            })
        });
        const errBody = await errRes.json();

        assert.equal(errRes.status, 200);
        assert.equal(errBody.success, true);
        assert.equal(errBody.analysisMethod, "rule-based");
        assert.equal(errBody.aiUsed, false);
        assert.equal(errBody.primaryMatch.errorCode, "ERESOLVE");

        // 4. Upload validation on POST /api/rulebased/analyze (missing file & unexpected field)
        const emptyForm = new FormData();
        const missingFileRes = await fetch(`${server.baseUrl}/api/rulebased/analyze`, {
            method: "POST",
            headers: auth.client.authHeader,
            body: emptyForm
        });
        const missingFileBody = await missingFileRes.json();
        assert.equal(missingFileRes.status, 400);
        assert.equal(missingFileBody.code, "MISSING_ZIP_FILE");

        const wrongFieldForm = new FormData();
        wrongFieldForm.append("zip", new Blob([zipBuf], { type: "application/zip" }), "counter.zip");
        const wrongFieldRes = await fetch(`${server.baseUrl}/api/rulebased/analyze`, {
            method: "POST",
            headers: auth.client.authHeader,
            body: wrongFieldForm
        });
        const wrongFieldBody = await wrongFieldRes.json();
        assert.equal(wrongFieldRes.status, 400);
        assert.equal(wrongFieldBody.code, "UNEXPECTED_FILE_FIELD");

        // 5. Retired /api/ai endpoints return 404
        const retiredAnalyzeRes = await fetch(`${server.baseUrl}/api/ai/analyze`, {
            method: "POST",
            body: new FormData()
        });
        const retiredAnalyzeBody = await retiredAnalyzeRes.json();
        assert.equal(retiredAnalyzeRes.status, 404);
        assert.equal(retiredAnalyzeBody.code, "ROUTE_NOT_FOUND");

        const retiredErrorRes = await fetch(`${server.baseUrl}/api/ai/analyze-error`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ error: "ERESOLVE" })
        });
        const retiredErrorBody = await retiredErrorRes.json();
        assert.equal(retiredErrorRes.status, 404);
        assert.equal(retiredErrorBody.code, "ROUTE_NOT_FOUND");
    } finally {
        auth.restore();
        await server.close();
    }
});

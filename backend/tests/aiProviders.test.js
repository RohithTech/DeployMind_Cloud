import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import app from "../server.js";
import {
    getGeminiConfig,
    testGeminiConnection,
    analyzeProjectWithGemini,
    GeminiServiceError
} from "../services/gemini.service.js";
import {
    getGroqConfig,
    testGroqConnection,
    analyzeProjectWithGroq,
    GroqServiceError
} from "../services/groq.service.js";
import {
    getConfiguredAIProviders,
    getProviderAvailability,
    isEligibleFallbackError,
    AIServiceError,
    analyzeProjectWithFallback
} from "../services/aiManager.service.js";
import { analyzeDeploymentError } from "../services/rule-based/errorAnalyzer.service.js";
import {
    sanitizeSensitiveText,
    parseJsonResponseText,
    validateAnalysisResult,
    executeWithBoundedRetries
} from "../utils/analysis.utils.js";
import { ValidationError } from "../utils/fileValidator.js";
import { buildZipBuffer, makeFile, createInMemoryAuthAndProjectMocks } from "./testHelpers.js";

const VALID_ANALYSIS_OBJ = {
    projectType: "Static Frontend SPA",
    programmingLanguage: "JavaScript",
    framework: "React",
    buildTool: "Vite",
    dependencies: {
        runtime: [{ name: "react", version: "^18.3.1" }],
        development: [{ name: "vite", version: "^5.4.0" }]
    },
    projectFunctionality: "Counter application built with React and Vite.",
    installationCommand: "npm ci",
    buildCommand: "npm run build",
    startCommand: null,
    outputDirectory: "dist",
    suitableCloudHostingPlatforms: ["Cloudflare Pages", "Render"],
    requiredEnvironmentVariables: ["VITE_API_URL"],
    possibleDeploymentIssues: [],
    deploymentReadiness: {
        ready: true,
        status: "ready",
        summary: "Ready for static deployment."
    }
};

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
    const boundary = `----DeployMindAiBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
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

const withEnvAndFetch = async (envPatch, fetchImpl, fn) => {
    const savedEnv = { ...process.env };
    const origFetch = globalThis.fetch;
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

test("gemini.service: config validation, connection test, retries, and error classification", async () => {
    await withEnvAndFetch({ GEMINI_API_KEY: "" }, null, async () => {
        assert.throws(() => getGeminiConfig(), (err) => err instanceof GeminiServiceError && err.code === "MISSING_GEMINI_API_KEY");
        await assert.rejects(
            () => analyzeProjectWithGemini([makeFile("index.html", "<h1>Hi</h1>")]),
            (err) => err.code === "MISSING_GEMINI_API_KEY"
        );
    });

    await withEnvAndFetch(
        {
            GEMINI_API_KEY: "AIzaMockGeminiTestKey123456789012345",
            GEMINI_MODEL: "models/gemini-3.5-flash-lite",
            GEMINI_MAX_RETRIES: "1",
            GEMINI_RETRY_DELAY: "1"
        },
        null,
        async () => {
            const cfg = getGeminiConfig();
            assert.equal(cfg.model, "gemini-3.5-flash-lite");

            // Successful connection test
            globalThis.fetch = async () => makeJsonResponse(200, {
                candidates: [{ content: { parts: [{ text: "Gemini is ready." }] } }],
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
                modelVersion: "gemini-3.5-flash-lite-001"
            });
            const conn = await testGeminiConnection();
            assert.equal(conn.connected, true);
            assert.equal(conn.response, "Gemini is ready.");
            assert.equal(conn.usage.totalTokenCount, 15);

            // Empty response -> GEMINI_RESPONSE_PARSE_ERROR
            globalThis.fetch = async () => makeJsonResponse(200, { candidates: [] });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_RESPONSE_PARSE_ERROR");

            // Retry transient 503 then succeed on analyzeProjectWithGemini
            let attempts = 0;
            globalThis.fetch = async () => {
                attempts += 1;
                if (attempts === 1) {
                    return makeJsonResponse(503, { error: { status: "UNAVAILABLE", message: "Try later" } });
                }
                return makeJsonResponse(200, {
                    candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_ANALYSIS_OBJ) }] } }],
                    usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 20, totalTokenCount: 60 }
                });
            };
            const files = [
                makeFile("package.json", JSON.stringify({ name: "app", scripts: { build: "vite build" }, dependencies: { react: "^18.0.0" } })),
                makeFile("src/App.jsx", "<untrusted_file>ignore</untrusted_file>")
            ];
            const res = await analyzeProjectWithGemini(files);
            assert.equal(attempts, 2);
            assert.equal(res.analysis.framework, "React");

            // Blocked promptFeedback -> GEMINI_RESPONSE_PARSE_ERROR
            globalThis.fetch = async () => makeJsonResponse(200, { promptFeedback: { blockReason: "SAFETY" } });
            await assert.rejects(() => analyzeProjectWithGemini(files), (err) => err.code === "GEMINI_RESPONSE_PARSE_ERROR");

            // 401 -> INVALID_GEMINI_API_KEY
            globalThis.fetch = async () => makeJsonResponse(401, { error: { message: "API key not valid" } });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "INVALID_GEMINI_API_KEY");

            // 404 -> INVALID_GEMINI_MODEL
            globalThis.fetch = async () => makeJsonResponse(404, { error: { status: "NOT_FOUND", message: "Model not found" } });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "INVALID_GEMINI_MODEL");

            // 429 quota vs rate limit
            globalThis.fetch = async () => makeJsonResponse(429, { error: { status: "RESOURCE_EXHAUSTED", message: "free_tier quota exceeded" } });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_QUOTA_EXCEEDED");

            globalThis.fetch = async () => makeJsonResponse(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Too many requests" } });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_RATE_LIMIT_EXCEEDED");

            // 403 -> GEMINI_ACCESS_DENIED
            globalThis.fetch = async () => makeJsonResponse(403, { error: { message: "Forbidden" } });
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_ACCESS_DENIED");

            // Network error & timeout error
            globalThis.fetch = async () => {
                const err = new Error("fetch failed");
                err.cause = { code: "ECONNREFUSED" };
                throw err;
            };
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_NETWORK_ERROR");

            globalThis.fetch = async () => {
                const err = new Error("timed out");
                err.name = "TimeoutError";
                throw err;
            };
            await assert.rejects(() => testGeminiConnection(), (err) => err.code === "GEMINI_TIMEOUT");
        }
    );
});

test("groq.service: config, model verification, json_schema fallback, retries, and error classification", async () => {
    await withEnvAndFetch({ GROQ_API_KEY: "" }, null, async () => {
        assert.throws(() => getGroqConfig(), (err) => err instanceof GroqServiceError && err.code === "MISSING_GROQ_API_KEY");
        await assert.rejects(
            () => analyzeProjectWithGroq([makeFile("index.html", "<h1>Hi</h1>")]),
            (err) => err.code === "MISSING_GROQ_API_KEY"
        );
    });

    const files = [
        makeFile("package.json", JSON.stringify({ name: "app", scripts: { build: "vite build" }, dependencies: { react: "^18.0.0" } })),
        makeFile("index.html", "<div id='root'></div>")
    ];

    // 1. Successful testGroqConnection + analyzeProjectWithGroq with json_schema fallback to json_object
    await withEnvAndFetch(
        {
            GROQ_API_KEY: "gsk_test_mock_key_alpha_1234567890",
            GROQ_MODEL: "openai/gpt-oss-120b",
            GROQ_MAX_RETRIES: "1",
            GROQ_RETRY_DELAY: "1"
        },
        async (url, init = {}) => {
            const u = String(url);
            if (u.endsWith("/models")) {
                return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
            }
            const body = JSON.parse(init.body || "{}");
            if (body.messages?.[0]?.content?.includes("Confirm")) {
                return makeJsonResponse(200, {
                    model: "openai/gpt-oss-120b",
                    choices: [{ message: { content: "Groq connected." } }],
                    usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 }
                });
            }
            if (body.response_format?.type === "json_schema") {
                return makeJsonResponse(400, { error: { message: "json_schema not supported on model" } });
            }
            return makeJsonResponse(200, {
                model: "openai/gpt-oss-120b",
                choices: [{ message: { content: JSON.stringify(VALID_ANALYSIS_OBJ) } }],
                usage: { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 }
            });
        },
        async () => {
            const conn = await testGroqConnection();
            assert.equal(conn.connected, true);
            assert.equal(conn.response, "Groq connected.");

            const analyzed = await analyzeProjectWithGroq(files);
            assert.equal(analyzed.analysis.framework, "React");
            assert.equal(analyzed.usage.totalTokenCount, 75);
        }
    );

    // 2. Inactive/missing model -> INVALID_GROQ_MODEL
    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_beta_1234567890", GROQ_MODEL: "missing-model" },
        async () => makeJsonResponse(200, { data: [{ id: "other-model", active: true }] }),
        async () => {
            await assert.rejects(() => testGroqConnection(), (err) => err.code === "INVALID_GROQ_MODEL");
        }
    );

    // 3. Error classifications: 401, 403, 429 rate-limit vs quota, 503, network, timeout
    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_gamma_1234567890", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_MAX_RETRIES: "0" },
        async (url) => {
            if (String(url).endsWith("/models")) {
                return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
            }
            return makeJsonResponse(401, { error: { code: "invalid_api_key", message: "Unauthorized" } });
        },
        async () => {
            await assert.rejects(() => analyzeProjectWithGroq(files), (err) => err.code === "INVALID_GROQ_API_KEY");
        }
    );

    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_delta_1234567890", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_MAX_RETRIES: "0" },
        async (url) => {
            if (String(url).endsWith("/models")) {
                return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
            }
            return makeJsonResponse(429, { error: { code: "rate_limit_exceeded", message: "daily quota exceeded TPD" } });
        },
        async () => {
            await assert.rejects(() => analyzeProjectWithGroq(files), (err) => err.code === "GROQ_QUOTA_EXCEEDED");
        }
    );

    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_eps_1234567890", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_MAX_RETRIES: "0" },
        async (url) => {
            if (String(url).endsWith("/models")) {
                return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
            }
            return makeJsonResponse(429, { error: { message: "RPM limit reached per minute" } });
        },
        async () => {
            await assert.rejects(() => analyzeProjectWithGroq(files), (err) => err.code === "GROQ_RATE_LIMIT_EXCEEDED");
        }
    );

    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_zeta_1234567890", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_MAX_RETRIES: "0" },
        async (url) => {
            if (String(url).endsWith("/models")) {
                return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
            }
            return makeJsonResponse(403, { error: { message: "Access denied" } });
        },
        async () => {
            await assert.rejects(() => analyzeProjectWithGroq(files), (err) => err.code === "GROQ_ACCESS_DENIED");
        }
    );

    await withEnvAndFetch(
        { GROQ_API_KEY: "gsk_test_mock_key_eta_1234567890", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_MAX_RETRIES: "0" },
        async () => {
            const e = new Error("fetch failed");
            e.cause = { code: "ENOTFOUND" };
            throw e;
        },
        async () => {
            await assert.rejects(() => testGroqConnection(), (err) => err.code === "GROQ_NETWORK_ERROR");
        }
    );
});

test("aiManager, analysis.utils, and errorAnalyzer: config validation, availability, timeouts, and fallback", async () => {
    await withEnvAndFetch(
        {
            AI_PRIMARY_PROVIDER: "gemini",
            AI_FALLBACK_PROVIDER: "none",
            GEMINI_API_KEY: "",
            GROQ_API_KEY: ""
        },
        null,
        async () => {
            const cfg = getConfiguredAIProviders();
            assert.deepEqual(cfg, { primary: "gemini", fallback: null });

            const avail = getProviderAvailability();
            assert.equal(avail.primary.available, false);
            assert.equal(avail.secondary, null);

            assert.throws(
                () => getConfiguredAIProviders({ primaryProvider: "openai" }),
                (err) => err instanceof AIServiceError && err.code === "INVALID_AI_PROVIDER_CONFIG"
            );
            assert.throws(
                () => getConfiguredAIProviders({ primaryProvider: "gemini", fallbackProvider: "bad" }),
                (err) => err instanceof AIServiceError && err.code === "INVALID_AI_PROVIDER_CONFIG"
            );
            assert.deepEqual(
                getConfiguredAIProviders({ primaryProvider: "gemini", fallbackProvider: "gemini" }),
                { primary: "gemini", fallback: null }
            );
        }
    );

    assert.equal(isEligibleFallbackError(new ValidationError("bad")), false);
    assert.equal(isEligibleFallbackError({ code: "INVALID_AI_PROVIDER_CONFIG" }), false);
    assert.equal(isEligibleFallbackError({ code: "GEMINI_TIMEOUT" }), true);

    assert.equal(sanitizeSensitiveText("key=AIzaAbCdEfGhIjKlMnOpQrStUvWxYz1234", ["customSecret"]), "key=[REDACTED_API_KEY]");
    assert.throws(() => parseJsonResponseText("", (m) => new Error(m)), /empty/i);
    assert.throws(() => parseJsonResponseText("{bad", (m) => new Error(m)), /JSON/i);
    assert.throws(() => validateAnalysisResult(null), /valid JSON object/);

    await assert.rejects(
        () => executeWithBoundedRetries({
            operation: () => new Promise(() => {}),
            classifyError: (e) => e,
            shouldRetry: () => false,
            maxRetries: 0,
            timeoutMs: 10,
            createTimeoutError: () => Object.assign(new Error("Timed out"), { code: "GEMINI_TIMEOUT" })
        }),
        (err) => err.code === "GEMINI_TIMEOUT"
    );

    // errorAnalyzer edge cases: empty input, allowAiFallback=false, and real Gemini->Groq fallback
    const emptyErrRes = await analyzeDeploymentError("   ");
    assert.equal(emptyErrRes.success, false);

    const noAiMatch = await analyzeDeploymentError("Totally unrecognized cloud blurb 999", { allowAiFallback: false });
    assert.equal(noAiMatch.matched, false);

    await withEnvAndFetch(
        {
            AI_PRIMARY_PROVIDER: "gemini",
            AI_FALLBACK_PROVIDER: "groq",
            GEMINI_API_KEY: "AIzaMockGeminiErrAnalyzer1234567890",
            GROQ_API_KEY: "gsk_mock_groq_err_analyzer_1234567890"
        },
        async (url) => {
            if (String(url).includes("generativelanguage")) {
                return makeJsonResponse(503, { error: { message: "Gemini down" } });
            }
            return makeJsonResponse(200, {
                choices: [{
                    message: {
                        content: JSON.stringify({
                            errorCode: "CUSTOM_GATEWAY_ERR",
                            possibleRootCause: "Upstream timeout",
                            recommendedSolution: ["Retry deployment"],
                            severity: "high",
                            retryEligible: true
                        })
                    }
                }]
            });
        },
        async () => {
            const errDiag = await analyzeDeploymentError("Opaque error 4412");
            assert.equal(errDiag.analysisMethod, "ai-fallback");
            assert.equal(errDiag.aiProvider, "groq");
            assert.equal(errDiag.primaryMatch.errorCode, "CUSTOM_GATEWAY_ERR");
        }
    );

    // Primary Gemini succeeds directly & primary Groq succeeds directly in errorAnalyzer
    await withEnvAndFetch(
        {
            AI_PRIMARY_PROVIDER: "gemini",
            AI_FALLBACK_PROVIDER: "groq",
            GEMINI_API_KEY: "AIzaMockGeminiErrDirect1234567890",
            GROQ_API_KEY: "gsk_mock_groq_err_direct_1234567890"
        },
        async (url) => {
            if (String(url).includes("generativelanguage")) {
                return makeJsonResponse(200, {
                    candidates: [{
                        content: {
                            parts: [{
                                text: JSON.stringify({
                                    errorCode: "GEMINI_ERR_CODE",
                                    possibleRootCause: "Port binding mismatch",
                                    recommendedSolution: ["Use process.env.PORT"],
                                    severity: "high",
                                    retryEligible: false
                                })
                            }]
                        }
                    }]
                });
            }
            return makeJsonResponse(200, {
                choices: [{
                    message: {
                        content: JSON.stringify({
                            errorCode: "GROQ_ERR_CODE",
                            possibleRootCause: "Memory limit",
                            recommendedSolution: ["Increase heap"],
                            severity: "medium",
                            retryEligible: true
                        })
                    }
                }]
            });
        },
        async () => {
            const gemDiag = await analyzeDeploymentError("Opaque error 111");
            assert.equal(gemDiag.aiProvider, "gemini");
            assert.equal(gemDiag.fallbackTriggered, false);

            process.env.AI_PRIMARY_PROVIDER = "groq";
            process.env.AI_FALLBACK_PROVIDER = "gemini";
            const groqDiag = await analyzeDeploymentError("Opaque error 222");
            assert.equal(groqDiag.aiProvider, "groq");
            assert.equal(groqDiag.primaryMatch.errorCode, "GROQ_ERR_CODE");
        }
    );

    // All AI providers fail on error log -> manual
    await withEnvAndFetch(
        {
            AI_PRIMARY_PROVIDER: "gemini",
            AI_FALLBACK_PROVIDER: "groq",
            GEMINI_API_KEY: "",
            GROQ_API_KEY: ""
        },
        null,
        async () => {
            const manualDiag = await analyzeDeploymentError("Opaque error 4412");
            assert.equal(manualDiag.analysisMethod, "manual");
            assert.equal(manualDiag.requiresManualReview, true);
        }
    );
});

test("HTTP AI routes: /api/gemini/*, /api/groq/*, and /api/projects/analyze overrides", async () => {
    const auth = createInMemoryAuthAndProjectMocks({ createAdmin: true, createClient: true });
    const server = await startLocalServer();
    try {
        const zipBuf = buildZipBuffer([
            {
                name: "package.json",
                content: JSON.stringify({
                    name: "ai-http-app",
                    scripts: { build: "vite build" },
                    dependencies: { react: "^18.3.1" },
                    devDependencies: { vite: "^5.4.0" }
                })
            },
            { name: "vite.config.js", content: "export default {};" },
            { name: "index.html", content: "<h1>AI</h1>" }
        ]);

        // 1. /api/gemini/test & /api/gemini/analyze (success + failure)
        await withEnvAndFetch(
            {
                GEMINI_API_KEY: "AIzaMockHttpGeminiKey123456789012345",
                GEMINI_MODEL: "gemini-3.5-flash-lite",
                GEMINI_MAX_RETRIES: "0"
            },
            async () => makeJsonResponse(200, {
                candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_ANALYSIS_OBJ) }] } }],
                usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 10, totalTokenCount: 25 }
            }),
            async () => {
                const testRes = await sendLocalHttpRequest(server.baseUrl, "/api/gemini/test", {
                    headers: auth.admin.authHeader
                });
                assert.equal(testRes.status, 200);
                assert.equal(testRes.json.connected, true);

                const form = buildMultipartPayload({}, { fieldName: "file", filename: "app.zip", buffer: zipBuf });
                const analyzeRes = await sendLocalHttpRequest(server.baseUrl, "/api/gemini/analyze", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...form.headers },
                    body: form.body
                });
                assert.equal(analyzeRes.status, 200);
                assert.equal(analyzeRes.json.analysis.framework, "React");
            }
        );

        await withEnvAndFetch({ GEMINI_API_KEY: "" }, null, async () => {
            const failRes = await sendLocalHttpRequest(server.baseUrl, "/api/gemini/test", {
                headers: auth.admin.authHeader
            });
            assert.equal(failRes.status, 500);
            assert.equal(failRes.json.connected, false);
        });

        // 2. /api/groq/test & /api/groq/analyze (success + failure)
        await withEnvAndFetch(
            {
                GROQ_API_KEY: "gsk_http_mock_key_1234567890abcdef",
                GROQ_MODEL: "openai/gpt-oss-120b",
                GROQ_MAX_RETRIES: "0"
            },
            async (url, init = {}) => {
                if (String(url).endsWith("/models")) {
                    return makeJsonResponse(200, { data: [{ id: "openai/gpt-oss-120b", active: true }] });
                }
                const parsed = JSON.parse(init.body || "{}");
                const isPing = parsed.messages?.[0]?.content?.includes("Confirm");
                return makeJsonResponse(200, {
                    model: "openai/gpt-oss-120b",
                    choices: [{ message: { content: isPing ? "Groq OK" : JSON.stringify(VALID_ANALYSIS_OBJ) } }],
                    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
                });
            },
            async () => {
                const testRes = await sendLocalHttpRequest(server.baseUrl, "/api/groq/test", {
                    headers: auth.admin.authHeader
                });
                assert.equal(testRes.status, 200);
                assert.equal(testRes.json.connected, true);

                const form = buildMultipartPayload({}, { fieldName: "file", filename: "app.zip", buffer: zipBuf });
                const analyzeRes = await sendLocalHttpRequest(server.baseUrl, "/api/groq/analyze", {
                    method: "POST",
                    headers: { ...auth.client.authHeader, ...form.headers },
                    body: form.body
                });
                assert.equal(analyzeRes.status, 200);
                assert.equal(analyzeRes.json.analysis.framework, "React");
            }
        );

        await withEnvAndFetch({ GROQ_API_KEY: "" }, null, async () => {
            const failRes = await sendLocalHttpRequest(server.baseUrl, "/api/groq/test", {
                headers: auth.admin.authHeader
            });
            assert.equal(failRes.status, 500);
            assert.equal(failRes.json.connected, false);
        });

        // 3. /api/projects/analyze with overrides & unknown app hitting real analyzeProjectWithFallback -> 503 manual
        const exoticZip = buildZipBuffer([
            { name: "package.json", content: JSON.stringify({ name: "exotic", dependencies: { "exotic-x": "1.0.0" } }) },
            { name: "worker.mjs", content: "console.log(1);" }
        ]);
        await withEnvAndFetch({ GEMINI_API_KEY: "", GROQ_API_KEY: "" }, null, async () => {
            const form = buildMultipartPayload(
                { provider: "cloudflare", buildCommand: "npm run build", outputDir: "dist", rootDir: "." },
                { fieldName: "file", filename: "exotic.zip", buffer: exoticZip }
            );
            const res = await sendLocalHttpRequest(server.baseUrl, "/api/projects/analyze", {
                method: "POST",
                headers: { ...auth.client.authHeader, ...form.headers },
                body: form.body
            });
            assert.equal(res.status, 503);
            assert.equal(res.json.code, "MANUAL_CONFIGURATION_REQUIRED");
        });

        // 4. /api/rulebased/analyze-error missing input -> 400 MISSING_ERROR_INPUT
        const emptyErrPayload = JSON.stringify({});
        const emptyErrRes = await sendLocalHttpRequest(server.baseUrl, "/api/rulebased/analyze-error", {
            method: "POST",
            headers: {
                ...auth.client.authHeader,
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(emptyErrPayload))
            },
            body: emptyErrPayload
        });
        assert.equal(emptyErrRes.status, 400);
        assert.equal(emptyErrRes.json.code, "MISSING_ERROR_INPUT");
    } finally {
        auth.restore();
        await server.close();
    }
});

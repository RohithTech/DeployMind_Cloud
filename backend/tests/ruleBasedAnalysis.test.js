import test from "node:test";
import assert from "node:assert/strict";

import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { createAIManager } from "../services/aiManager.service.js";
import { detectFramework } from "../services/rule-based/frameworkDetector.service.js";
import { ValidationError } from "../utils/fileValidator.js";
import { makeFile } from "./testHelpers.js";

const createSpyAIAnalyzer = (responseOverride = null) => {
    let calls = 0;
    const fn = async () => {
        calls += 1;
        if (responseOverride instanceof Error) {
            throw responseOverride;
        }
        return responseOverride || {
            provider: "gemini",
            model: "gemini-3.5-flash-lite",
            modelVersion: "gemini-3.5-flash-lite-001",
            inspectedFiles: ["package.json"],
            projectStructure: ["package.json", "index.js"],
            excludedRulesApplied: ["node_modules"],
            analysis: {
                projectType: "Backend Web App",
                programmingLanguage: "JavaScript",
                framework: "Custom Node Service",
                buildTool: "None",
                dependencies: { runtime: [{ name: "exotic-lib", version: "^1.0.0" }], development: [] },
                projectFunctionality: "Custom worker service using exotic-lib.",
                installationCommand: "npm ci",
                buildCommand: "None",
                startCommand: "node worker.mjs",
                outputDirectory: ".",
                suitableCloudHostingPlatforms: ["Render"],
                requiredEnvironmentVariables: ["WORKER_TOKEN"],
                possibleDeploymentIssues: [],
                deploymentReadiness: {
                    ready: true,
                    status: "ready",
                    summary: "Ready for custom Node deployment."
                }
            },
            usage: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
            fallbackTriggered: false,
            fallbackReason: null
        };
    };

    return {
        analyze: fn,
        getCallCount: () => calls
    };
};

test("Plain HTML/CSS/JS project analyzed by rule-based engine with ZERO AI calls", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("index.html", "<!doctype html><html><body><h1>Hello</h1></body></html>"),
        makeFile("style.css", "body { margin: 0; }"),
        makeFile("script.js", "console.log('ready');")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.success, true);
    assert.equal(result.analysisMethod, "rule-based");
    assert.equal(result.aiUsed, false);
    assert.equal(result.fallbackTriggered, false);
    assert.equal(result.framework, "HTML/CSS/JS");
    assert.equal(result.projectType, "static");
    assert.equal(result.configuration.outputDir, ".");
    assert.ok(result.confidenceScore >= 90);
    assert.deepEqual(result.supportedProviders, ["cloudflare", "render"]);
    assert.equal(result.deploymentStatus, "not_deployed");
});

test("React + Vite counter project analyzed deterministically with ZERO AI calls", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "react-counter-test",
            scripts: { dev: "vite", build: "vite build" },
            dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
            devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" }
        })),
        makeFile("package-lock.json", "{}"),
        makeFile("vite.config.js", "export default { plugins: [] };"),
        makeFile("index.html", "<div id='root'></div>"),
        makeFile("src/App.jsx", "export default function App(){ return <h1>Counter</h1>; }")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.analysisMethod, "rule-based");
    assert.equal(result.aiUsed, false);
    assert.equal(result.framework, "React + Vite");
    assert.equal(result.language, "JavaScript");
    assert.equal(result.projectType, "static");
    assert.equal(result.packageManager, "npm");
    assert.equal(result.configuration.installCommand, "npm ci");
    assert.equal(result.configuration.buildCommand, "npm run build");
    assert.equal(result.configuration.startCommand, null);
    assert.equal(result.configuration.outputDir, "dist");
    assert.ok(result.confidenceScore >= 90);
});

test("React + TypeScript project detects TypeScript language and ZERO AI calls", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "react-ts-app",
            scripts: { build: "tsc && vite build" },
            dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
            devDependencies: { vite: "^5.4.0", typescript: "^5.5.0" }
        })),
        makeFile("tsconfig.json", "{ \"compilerOptions\": { \"strict\": true } }"),
        makeFile("vite.config.ts", "export default {};"),
        makeFile("src/main.tsx", "import React from 'react';")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.framework, "React + Vite");
    assert.equal(result.language, "TypeScript");
    assert.equal(result.configuration.installCommand, "npm install");
    assert.equal(result.configuration.buildCommand, "npm run build");
    assert.ok(result.matchedRules.includes("TYPESCRIPT_DETECTED"));
});

test("Vue + Vite project analyzed deterministically with ZERO AI calls", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "vue-app",
            scripts: { build: "vite build" },
            dependencies: { vue: "^3.4.0" },
            devDependencies: { vite: "^5.3.0", "@vitejs/plugin-vue": "^5.0.0" }
        })),
        makeFile("pnpm-lock.yaml", "lockfileVersion: '9.0'"),
        makeFile("vite.config.js", "export default {};"),
        makeFile("src/App.vue", "<template><h1>Vue</h1></template>")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.framework, "Vue + Vite");
    assert.equal(result.packageManager, "pnpm");
    assert.equal(result.configuration.installCommand, "pnpm install --frozen-lockfile");
    assert.equal(result.configuration.buildCommand, "pnpm run build");
    assert.equal(result.configuration.outputDir, "dist");
});

test("Express.js backend analyzed deterministically with accurate adapter support", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "express-api",
            main: "server.js",
            scripts: { start: "node server.js" },
            dependencies: { express: "^4.19.2", mongoose: "^8.0.0" }
        })),
        makeFile("package-lock.json", "{}"),
        makeFile(".env.example", "MONGODB_URI=mongodb://localhost:27017/app\nJWT_SECRET=changeme"),
        makeFile("server.js", "import express from 'express'; const app = express(); app.listen(process.env.PORT || 3000);")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.framework, "Express.js");
    assert.equal(result.projectType, "backend");
    assert.equal(result.configuration.installCommand, "npm ci");
    assert.equal(result.configuration.startCommand, "npm start");
    assert.deepEqual(result.supportedProviders, []);
    assert.ok(result.requiredEnvironmentVariables.includes("MONGODB_URI"));
    assert.ok(result.requiredEnvironmentVariables.includes("JWT_SECRET"));
    assert.equal(result.databaseRequirements[0].type, "MongoDB");
});

test("Next.js SSR and Next.js static export both detected accurately without AI", async () => {
    const spy = createSpyAIAnalyzer();
    const ssrFiles = [
        makeFile("package.json", JSON.stringify({
            name: "next-ssr",
            scripts: { build: "next build", start: "next start" },
            dependencies: { next: "14.2.0", react: "18.3.1", "react-dom": "18.3.1" }
        })),
        makeFile("next.config.mjs", "export default {};"),
        makeFile("app/page.tsx", "export default function Page() { return null; }")
    ];

    const ssrResult = await analyzeProjectRuleFirst(ssrFiles, { aiAnalyzer: spy.analyze, silentLogs: true });
    assert.equal(spy.getCallCount(), 0);
    assert.equal(ssrResult.framework, "Next.js");
    assert.equal(ssrResult.projectType, "ssr");
    assert.equal(ssrResult.configuration.outputDir, ".next");
    assert.equal(ssrResult.configuration.startCommand, "npm start");

    const exportFiles = [
        makeFile("package.json", JSON.stringify({
            name: "next-static",
            scripts: { build: "next build" },
            dependencies: { next: "14.2.0", react: "18.3.1", "react-dom": "18.3.1" }
        })),
        makeFile("next.config.mjs", "export default { output: 'export' };"),
        makeFile("app/page.jsx", "export default function Page() { return null; }")
    ];

    const exportResult = await analyzeProjectRuleFirst(exportFiles, { aiAnalyzer: spy.analyze, silentLogs: true });
    assert.equal(spy.getCallCount(), 0);
    assert.equal(exportResult.framework, "Next.js");
    assert.equal(exportResult.projectType, "static");
    assert.equal(exportResult.configuration.outputDir, "out");
    assert.equal(exportResult.configuration.buildCommand, "npm run build");
    // Provider compatibility registry intentionally excludes Next.js until dedicated adapters are implemented
    assert.deepEqual(exportResult.supportedProviders, []);
    assert.equal(exportResult.providerCompatibility.cloudflare.supported, false);
    assert.equal(exportResult.providerCompatibility.render.supported, false);
});

test("Nested parent directory in file list auto-detects project root", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("README.md", "# Wrapper repo"),
        makeFile("my-nested-app/package.json", JSON.stringify({
            name: "nested-vite",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.0.0", "react-dom": "^18.0.0" },
            devDependencies: { vite: "^5.0.0" }
        })),
        makeFile("my-nested-app/vite.config.js", "export default {};"),
        makeFile("my-nested-app/index.html", "<div id='root'></div>")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });
    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.rootDirectory, "my-nested-app");
    assert.equal(result.framework, "React + Vite");
});

test("MERN full-stack project detects both services and database link without AI", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("frontend/package.json", JSON.stringify({
            name: "mern-client",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.3.0", "react-dom": "^18.3.0" },
            devDependencies: { vite: "^5.2.0" }
        })),
        makeFile("frontend/vite.config.js", "export default { server: { proxy: { '/api': 'http://localhost:5000' } } };"),
        makeFile("frontend/.env.example", "VITE_API_URL=http://localhost:5000"),
        makeFile("backend/package.json", JSON.stringify({
            name: "mern-server",
            main: "server.js",
            scripts: { start: "node server.js" },
            dependencies: { express: "^4.19.0", mongoose: "^8.2.0" }
        })),
        makeFile("backend/server.js", "import express from 'express'; import mongoose from 'mongoose';")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.analysisMethod, "rule-based");
    assert.equal(result.isFullstack, true);
    assert.equal(result.framework, "MERN Stack");
    assert.equal(result.projectType, "fullstack");
    assert.equal(result.services.length, 2);
    assert.equal(result.multiServiceDeploymentSupported, false);
    assert.ok(result.serviceDependencies.some((d) => d.type === "http_api"));
    assert.ok(result.serviceDependencies.some((d) => d.type === "database" && d.to === "MongoDB"));
});

test("Custom build command and custom output directory are respected", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "custom-vite",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.0.0" },
            devDependencies: { vite: "^5.0.0" }
        })),
        makeFile("vite.config.js", "export default { build: { outDir: 'public_html/app' } };"),
        makeFile("index.html", "<div id='root'></div>")
    ];

    const result = await analyzeProjectRuleFirst(files, {
        aiAnalyzer: spy.analyze,
        silentLogs: true,
        overrides: { buildCommand: "npm run build:custom" }
    });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.configuration.outputDir, "public_html/app");
    assert.equal(result.configuration.buildCommand, "npm run build:custom");
});

test("75-89% moderate confidence triggers additional inspection and succeeds without AI", async () => {
    const spy = createSpyAIAnalyzer();
    // React + Vite with vite.config.js and custom build script ("rollup -c"):
    // Shallow scan scores 85% (55 deps + 15 vite.config + 15 valid build script = 85% -> 75-89% band).
    // Additional deep inspection reads src/nested/entry.js and finds `import React`, boosting to 100%!
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "moderate-react-vite",
            scripts: { build: "rollup -c" },
            dependencies: { react: "^18.2.0" },
            devDependencies: { vite: "^5.0.0" }
        })),
        makeFile("vite.config.js", "export default {};"),
        makeFile("src/nested/entry.js", "import React from 'react'; export const App = () => null;")
    ];

    const result = await analyzeProjectRuleFirst(files, {
        aiAnalyzer: spy.analyze,
        silentLogs: true
    });

    assert.equal(spy.getCallCount(), 0);
    assert.equal(result.initialConfidenceScore, 85);
    assert.equal(result.additionalInspectionPerformed, true);
    assert.equal(result.analysisMethod, "rule-based");
    assert.equal(result.confidenceScore, 100);
});

test("Predictable errors (missing package.json, invalid JSON, conflicting lockfiles) NEVER trigger AI", async () => {
    const spy = createSpyAIAnalyzer();

    // Missing package.json in JS project
    await assert.rejects(
        () => analyzeProjectRuleFirst([makeFile("src/app.js", "console.log(1);")], { aiAnalyzer: spy.analyze, silentLogs: true }),
        (err) => err instanceof ValidationError && err.code === "MISSING_PACKAGE_JSON"
    );

    // Invalid package.json syntax
    await assert.rejects(
        () => analyzeProjectRuleFirst([makeFile("package.json", "{ broken json")], { aiAnalyzer: spy.analyze, silentLogs: true }),
        (err) => err instanceof ValidationError && err.code === "INVALID_PACKAGE_JSON"
    );

    // Conflicting lockfiles
    await assert.rejects(
        () => analyzeProjectRuleFirst([
            makeFile("package.json", JSON.stringify({
                name: "conflict",
                scripts: { build: "vite build" },
                dependencies: { react: "^18.0.0" },
                devDependencies: { vite: "^5.0.0" }
            })),
            makeFile("package-lock.json", "{}"),
            makeFile("yarn.lock", "# yarn")
        ], { aiAnalyzer: spy.analyze, silentLogs: true }),
        (err) => err instanceof ValidationError && err.code === "CONFLICTING_LOCKFILES"
    );

    assert.equal(spy.getCallCount(), 0);
});

test("Unknown framework triggers AI fallback and returns validated AI config", async () => {
    const spy = createSpyAIAnalyzer();
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "unknown-exotic-app",
            dependencies: { "exotic-lib": "^1.0.0" }
        })),
        makeFile("worker.mjs", "console.log('custom worker');")
    ];

    const result = await analyzeProjectRuleFirst(files, { aiAnalyzer: spy.analyze, silentLogs: true });

    assert.equal(spy.getCallCount(), 1);
    assert.equal(result.success, true);
    assert.equal(result.analysisMethod, "ai-fallback");
    assert.equal(result.aiUsed, true);
    assert.equal(result.fallbackTriggered, true);
    assert.equal(result.aiProvider, "gemini");
    assert.equal(result.framework, "Custom Node Service");
    assert.ok(result.partialRuleFindings);
    assert.equal(result.configurationValidation.valid, true);
});

test("Gemini failure automatically falls back to Groq via createAIManager", async () => {
    const manager = createAIManager({
        geminiAnalyzer: async () => {
            const err = new Error("429 Resource Exhausted");
            err.code = "GEMINI_RATE_LIMIT_EXCEEDED";
            err.status = 429;
            throw err;
        },
        groqAnalyzer: async () => ({
            model: "openai/gpt-oss-120b",
            modelVersion: "openai/gpt-oss-120b",
            analysis: {
                projectType: "Backend Web App",
                programmingLanguage: "JavaScript",
                framework: "Custom Node Service",
                buildTool: "None",
                dependencies: { runtime: [], development: [] },
                projectFunctionality: "Custom app",
                installationCommand: "npm install",
                buildCommand: "None",
                startCommand: "node worker.mjs",
                outputDirectory: ".",
                suitableCloudHostingPlatforms: ["Render"],
                requiredEnvironmentVariables: [],
                possibleDeploymentIssues: [],
                deploymentReadiness: { ready: true, status: "ready", summary: "Ready" }
            },
            usage: { promptTokenCount: 50, candidatesTokenCount: 30, totalTokenCount: 80 }
        })
    });

    const files = [
        makeFile("package.json", JSON.stringify({ name: "exotic", dependencies: { "exotic-lib": "1.0.0" } })),
        makeFile("worker.mjs", "console.log(1);")
    ];

    const result = await analyzeProjectRuleFirst(files, {
        aiAnalyzer: manager.analyzeProject,
        silentLogs: true
    });

    assert.equal(result.success, true);
    assert.equal(result.analysisMethod, "ai-fallback");
    assert.equal(result.aiProvider, "groq");
    assert.equal(result.fallbackReason.aiProviderFallbackTriggered, true);
    assert.equal(result.fallbackReason.aiProviderFallbackReason.code, "GEMINI_RATE_LIMIT_EXCEEDED");
});

test("Both AI providers unavailable returns structured manual configuration response", async () => {
    const manager = createAIManager({
        geminiAnalyzer: async () => {
            const err = new Error("Gemini down");
            err.code = "GEMINI_SERVICE_UNAVAILABLE";
            throw err;
        },
        groqAnalyzer: async () => {
            const err = new Error("Groq down");
            err.code = "GROQ_SERVICE_UNAVAILABLE";
            throw err;
        }
    });

    const files = [
        makeFile("package.json", JSON.stringify({ name: "exotic", dependencies: { "exotic-lib": "1.0.0" } })),
        makeFile("worker.mjs", "console.log(1);")
    ];

    const result = await analyzeProjectRuleFirst(files, {
        aiAnalyzer: manager.analyzeProject,
        silentLogs: true
    });

    assert.equal(result.success, false);
    assert.equal(result.statusCode, 503);
    assert.equal(result.code, "MANUAL_CONFIGURATION_REQUIRED");
    assert.equal(result.analysisMethod, "manual");
    assert.equal(result.requiresManualConfiguration, true);
    assert.equal(result.aiUsed, false);
    assert.ok(Array.isArray(result.manualConfigurationRequiredFields));
});

test("Legacy detectFramework preserves exact contract for Render and Cloudflare controllers", () => {
    const files = [
        makeFile("package.json", JSON.stringify({
            name: "cra-app",
            scripts: { build: "react-scripts build" },
            dependencies: { react: "^18.2.0", "react-dom": "^18.2.0", "react-scripts": "5.0.1" }
        }))
    ];

    const info = detectFramework(files);
    assert.equal(info.framework, "Create React App");
    assert.equal(info.serviceType, "static_site");
    assert.equal(info.buildCommand, "npm install && npm run build");
    assert.equal(info.publishPath, "build");
});

test("RULE_BASED_ROUTING=false skips rule-based detection, uses AI routing, and retains validation", async () => {
    const prevRouting = process.env.RULE_BASED_ROUTING;
    const prevPrimary = process.env.AI_PRIMARY_PROVIDER;
    const prevFallback = process.env.AI_FALLBACK_PROVIDER;

    try {
        process.env.RULE_BASED_ROUTING = "false";
        process.env.AI_PRIMARY_PROVIDER = "groq";
        process.env.AI_FALLBACK_PROVIDER = "gemini";

        const callOrder = [];
        const manager = createAIManager({
            groqAnalyzer: async () => {
                callOrder.push("groq");
                return {
                    model: "openai/gpt-oss-120b",
                    modelVersion: "openai/gpt-oss-120b",
                    analysis: {
                        projectType: "Static Frontend SPA",
                        programmingLanguage: "JavaScript",
                        framework: "React + Vite",
                        buildTool: "Vite",
                        dependencies: { runtime: [], development: [] },
                        projectFunctionality: "Counter app",
                        installationCommand: "npm ci",
                        buildCommand: "npm run build",
                        startCommand: null,
                        outputDirectory: "dist",
                        suitableCloudHostingPlatforms: ["Cloudflare Pages"],
                        requiredEnvironmentVariables: [],
                        possibleDeploymentIssues: [],
                        deploymentReadiness: { ready: true, status: "ready", summary: "Ready" }
                    },
                    usage: { promptTokenCount: 40, candidatesTokenCount: 20, totalTokenCount: 60 }
                };
            },
            geminiAnalyzer: async () => {
                callOrder.push("gemini");
                throw new Error("Should not call secondary when primary succeeds");
            }
        });

        const reactFiles = [
            makeFile("package.json", JSON.stringify({
                name: "react-counter",
                scripts: { build: "vite build" },
                dependencies: { react: "^18.3.1" },
                devDependencies: { vite: "^5.4.0" }
            })),
            makeFile("vite.config.js", "export default {};"),
            makeFile("index.html", "<div id='root'></div>")
        ];

        const result = await analyzeProjectRuleFirst(reactFiles, {
            aiAnalyzer: manager.analyzeProject,
            silentLogs: true
        });

        assert.deepEqual(callOrder, ["groq"]);
        assert.equal(result.ruleBasedRouting, false);
        assert.equal(result.analysisMethod, "ai-direct");
        assert.equal(result.aiUsed, true);
        assert.equal(result.aiProvider, "groq");
        assert.equal(result.fallbackTriggered, false);
        assert.equal(result.configurationValidation.valid, true);

        // Security & JSON validation must still reject invalid package.json without calling AI
        await assert.rejects(
            () => analyzeProjectRuleFirst([makeFile("package.json", "{ invalid json")], {
                aiAnalyzer: manager.analyzeProject,
                silentLogs: true
            }),
            (err) => err instanceof ValidationError && err.code === "INVALID_PACKAGE_JSON"
        );
        assert.deepEqual(callOrder, ["groq"]);
    } finally {
        if (prevRouting === undefined) delete process.env.RULE_BASED_ROUTING;
        else process.env.RULE_BASED_ROUTING = prevRouting;

        if (prevPrimary === undefined) delete process.env.AI_PRIMARY_PROVIDER;
        else process.env.AI_PRIMARY_PROVIDER = prevPrimary;

        if (prevFallback === undefined) delete process.env.AI_FALLBACK_PROVIDER;
        else process.env.AI_FALLBACK_PROVIDER = prevFallback;
    }
});

test("Dynamic .env AI provider order (AI_PRIMARY_PROVIDER=groq -> AI_FALLBACK_PROVIDER=gemini) works on fallback", async () => {
    const prevRouting = process.env.RULE_BASED_ROUTING;
    const prevPrimary = process.env.AI_PRIMARY_PROVIDER;
    const prevFallback = process.env.AI_FALLBACK_PROVIDER;

    try {
        process.env.RULE_BASED_ROUTING = "true";
        process.env.AI_PRIMARY_PROVIDER = "groq";
        process.env.AI_FALLBACK_PROVIDER = "gemini";

        const callOrder = [];
        const manager = createAIManager({
            groqAnalyzer: async () => {
                callOrder.push("groq");
                const err = new Error("Groq rate limit");
                err.code = "GROQ_RATE_LIMIT_EXCEEDED";
                throw err;
            },
            geminiAnalyzer: async () => {
                callOrder.push("gemini");
                return {
                    model: "gemini-3.5-flash-lite",
                    modelVersion: "gemini-3.5-flash-lite-001",
                    analysis: {
                        projectType: "Backend Web App",
                        programmingLanguage: "JavaScript",
                        framework: "Custom Worker",
                        buildTool: "None",
                        dependencies: { runtime: [], development: [] },
                        projectFunctionality: "Worker",
                        installationCommand: "npm install",
                        buildCommand: "None",
                        startCommand: "node worker.mjs",
                        outputDirectory: ".",
                        suitableCloudHostingPlatforms: ["Render"],
                        requiredEnvironmentVariables: [],
                        possibleDeploymentIssues: [],
                        deploymentReadiness: { ready: true, status: "ready", summary: "Ready" }
                    },
                    usage: { promptTokenCount: 30, candidatesTokenCount: 15, totalTokenCount: 45 }
                };
            }
        });

        const unknownFiles = [
            makeFile("package.json", JSON.stringify({ name: "exotic", dependencies: { "exotic-lib": "1.0.0" } })),
            makeFile("worker.mjs", "console.log(1);")
        ];

        const result = await analyzeProjectRuleFirst(unknownFiles, {
            aiAnalyzer: manager.analyzeProject,
            silentLogs: true
        });

        assert.deepEqual(callOrder, ["groq", "gemini"]);
        assert.equal(result.ruleBasedRouting, true);
        assert.equal(result.analysisMethod, "ai-fallback");
        assert.equal(result.aiProvider, "gemini");
        assert.equal(result.fallbackReason.aiProviderFallbackTriggered, true);
        assert.equal(result.fallbackReason.aiProviderFallbackReason.code, "GROQ_RATE_LIMIT_EXCEEDED");
    } finally {
        if (prevRouting === undefined) delete process.env.RULE_BASED_ROUTING;
        else process.env.RULE_BASED_ROUTING = prevRouting;

        if (prevPrimary === undefined) delete process.env.AI_PRIMARY_PROVIDER;
        else process.env.AI_PRIMARY_PROVIDER = prevPrimary;

        if (prevFallback === undefined) delete process.env.AI_FALLBACK_PROVIDER;
        else process.env.AI_FALLBACK_PROVIDER = prevFallback;
    }
});

import test from "node:test";
import assert from "node:assert/strict";

import { detectFramework } from "../services/rule-based/frameworkDetector.service.js";
import { analyzeProjectRuleFirst, isRuleBasedRoutingEnabled } from "../services/ruleBasedAnalysis.service.js";
import { detectFullstackProject } from "../services/rule-based/fullstackDetector.service.js";
import { scanProjectFiles } from "../services/rule-based/projectScanner.service.js";
import { detectPackageManager, parsePackageManagerField, formatRunScriptCommand } from "../services/rule-based/packageManagerDetector.service.js";
import { generateDeploymentConfig, detectDatabaseRequirements } from "../services/rule-based/configGenerator.service.js";
import { calculateConfidenceAssessment } from "../services/rule-based/confidenceScorer.service.js";
import { validateDeploymentConfig, validateScriptSafety, sanitizeRelativePath, isSafeCommandString } from "../utils/configValidator.js";
import { ValidationError } from "../utils/fileValidator.js";
import { makeFile } from "./testHelpers.js";

test("frameworkDetector: error guards and yarn/pnpm/bun command formatting", () => {
    assert.throws(() => detectFramework([]), (e) => e instanceof ValidationError && e.code === "EMPTY_PROJECT");

    assert.throws(
        () => detectFramework([
            makeFile("package.json", JSON.stringify({ name: "c" })),
            makeFile("package-lock.json", "{}"),
            makeFile("yarn.lock", "#")
        ]),
        (e) => e.code === "CONFLICTING_LOCKFILES"
    );

    assert.throws(
        () => detectFramework([makeFile("about.html", "<h1>About</h1>")]),
        (e) => e.code === "MISSING_BUILD_CONFIGURATION"
    );

    assert.throws(
        () => detectFramework([
            makeFile("package.json", JSON.stringify({ name: "api", dependencies: { express: "^4.19.0" } })),
            makeFile("server.js", "import express from 'express';")
        ]),
        (e) => e.code === "UNSUPPORTED_FRAMEWORK"
    );

    assert.throws(
        () => detectFramework([
            makeFile("package.json", JSON.stringify({
                name: "no-build",
                dependencies: { react: "^18.0.0" },
                devDependencies: { vite: "^5.0.0" }
            })),
            makeFile("index.html", "<div id='root'></div>")
        ]),
        (e) => e.code === "MISSING_BUILD_CONFIGURATION"
    );

    const reactFiles = (lockName) => [
        makeFile("package.json", JSON.stringify({
            name: "r",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.0.0" },
            devDependencies: { vite: "^5.0.0" }
        })),
        makeFile(lockName, "lock"),
        makeFile("index.html", "<div id='root'></div>")
    ];

    assert.equal(detectFramework(reactFiles("yarn.lock")).buildCommand, "yarn install && yarn build");
    assert.equal(detectFramework(reactFiles("pnpm-lock.yaml")).buildCommand, "pnpm install && pnpm run build");
    assert.equal(detectFramework(reactFiles("bun.lockb")).buildCommand, "bun install && bun run build");
    assert.equal(detectFramework(reactFiles("yarn.lock"), { buildCommandMode: "buildOnly" }).buildCommand, "yarn build");
});

test("fullstackDetector: root backend + sub-frontend, single-manifest MERN, docker-compose, and unknown subproject", () => {
    // Case 2: root Express + client/ React + docker-compose.yml
    const rootBackendScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({
            name: "root-api",
            main: "server.js",
            scripts: { start: "node server.js" },
            dependencies: { express: "^4.19.0", mongoose: "^8.0.0" }
        })),
        makeFile("server.js", "import express from 'express'; const app = express();"),
        makeFile("docker-compose.yml", "version: '3'\nservices:\n  web:\n    build: ."),
        makeFile("client/package.json", JSON.stringify({
            name: "client",
            scripts: { build: "vite build" },
            dependencies: { react: "^18.3.0" },
            devDependencies: { vite: "^5.4.0" }
        })),
        makeFile("client/.env.example", "VITE_API_URL=http://localhost:5000"),
        makeFile("client/index.html", "<div id='root'></div>")
    ]);
    const case2 = detectFullstackProject(rootBackendScan);
    assert.equal(case2.isFullstack, true);
    assert.equal(case2.framework, "MERN Stack");
    assert.ok(case2.serviceDependencies.some((d) => d.type === "orchestration"));

    // Case 3: single package.json combining Express + React + MongoDB
    const combinedScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({
            name: "monolith-mern",
            dependencies: { express: "^4.19.0", react: "^18.3.0", mongoose: "^8.0.0" }
        })),
        makeFile("index.html", "<div id='root'></div>")
    ]);
    const case3 = detectFullstackProject(combinedScan);
    assert.equal(case3.isFullstack, true);
    assert.equal(case3.framework, "MERN Stack");
    assert.ok(case3.matchedRules.includes("COMBINED_FRONTEND_BACKEND_DEPENDENCIES"));

    // Undetected frontend dir + detected backend dir
    const partialScan = scanProjectFiles([
        makeFile("frontend/index.html", "<h1>No pkg but html</h1>"),
        makeFile("frontend/package.json", JSON.stringify({ name: "unknown-fe", dependencies: { "weird-ui": "1.0.0" } })),
        makeFile("backend/package.json", JSON.stringify({ name: "be", scripts: { start: "node app.js" }, dependencies: { express: "^4.19.0" } })),
        makeFile("backend/app.js", "import express from 'express';")
    ]);
    const partialRes = detectFullstackProject(partialScan);
    assert.equal(partialRes.isFullstack, true);
    const frontendSvc = partialRes.services.find((s) => s.serviceRoot === "frontend");
    assert.ok(frontendSvc);
    assert.equal(frontendSvc.detected, false);
});

test("projectScanner, packageManagerDetector, configGenerator, and confidenceScorer edge cases", () => {
    // Package manager edge cases
    assert.equal(parsePackageManagerField(""), null);
    assert.equal(parsePackageManagerField("not valid!").supported, false);
    assert.equal(formatRunScriptCommand("npm", ""), null);

    const unsupportedPmScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({ name: "pm", packageManager: "pip@24.0" }))
    ]);
    assert.equal(detectPackageManager(unsupportedPmScan).conflictCode, "UNSUPPORTED_PACKAGE_MANAGER");

    const mismatchPmScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({ name: "pm", packageManager: "yarn@4.0.0" })),
        makeFile("package-lock.json", "{}")
    ]);
    assert.equal(detectPackageManager(mismatchPmScan).conflictCode, "CONFLICTING_PACKAGE_MANAGER_CONFIG");

    const javaConflictScan = scanProjectFiles([
        makeFile("pom.xml", "<project></project>"),
        makeFile("build.gradle", "plugins {}")
    ]);
    assert.equal(detectPackageManager(javaConflictScan).conflictCode, "CONFLICTING_BUILD_TOOLS");

    const mvnwScan = scanProjectFiles([
        makeFile("pom.xml", "<project><artifactId>svc</artifactId><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>"),
        makeFile("mvnw", "#!/bin/sh")
    ]);
    assert.equal(detectPackageManager(mvnwScan).installCommand, "./mvnw clean package -DskipTests");

    // Config files: wrangler.toml, wrangler.jsonc, render.yaml, vercel.json, Dockerfile, .nvmrc, .python-version
    const configScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({
            name: "cfg-app",
            scripts: { "build:prod": "vite build" },
            dependencies: { react: "^18.0.0", pg: "^8.11.0", redis: "^4.6.0", "@prisma/client": "^5.0.0" },
            devDependencies: { vite: "^5.0.0" }
        })),
        makeFile("vercel.json", JSON.stringify({ buildCommand: "npm run build:prod", outputDirectory: "web-dist" })),
        makeFile("render.yaml", "services:\n  - type: web\n    buildCommand: npm run build\n    staticPublishPath: render-dist\n    startCommand: node srv.js"),
        makeFile("wrangler.toml", 'pages_build_output_dir = "cf-out"'),
        makeFile("Dockerfile", "FROM node:20-alpine\nEXPOSE 8080\nCMD [\"node\", \"index.js\"]"),
        makeFile(".nvmrc", "v20.11.0"),
        makeFile("index.html", "<h1>App</h1>")
    ]);
    assert.equal(configScan.configs.runtimeHints.node, "20.11.0");
    assert.equal(configScan.configs.dockerfile.exposedPort, 8080);

    const pmRes = detectPackageManager(configScan);
    const cfg = generateDeploymentConfig({
        scanResult: configScan,
        frameworkMatch: {
            id: "react-vite",
            framework: "React + Vite",
            language: "JavaScript",
            projectType: "static",
            serviceType: "static_site",
            requiresBuild: true
        },
        packageManagerResult: pmRes,
        overrides: { buildCommand: "rm -rf / && evil", outputDir: "../bad", rootDir: "sub" }
    });
    assert.equal(cfg.configuration.buildCommand, "npm run build:prod");
    assert.equal(cfg.configuration.outputDir, "cf-out");
    assert.equal(cfg.rootDirectory, "sub");
    assert.ok(cfg.warnings.some((w) => w.includes("unsafe custom buildCommand")));
    assert.ok(cfg.warnings.some((w) => w.includes("unsafe custom outputDir")));

    const dbs = detectDatabaseRequirements(configScan);
    assert.ok(dbs.some((d) => d.type === "PostgreSQL"));
    assert.ok(dbs.some((d) => d.type === "Redis"));
    assert.ok(dbs.some((d) => d.type === "Prisma"));

    // wrangler.jsonc & .python-version
    const jsoncScan = scanProjectFiles([
        makeFile("requirements.txt", "flask==3.0.0\npsycopg2-binary==2.9.9"),
        makeFile("app.py", "from flask import Flask"),
        makeFile("wrangler.jsonc", '{ "pages_build_output_dir": "out" }'),
        makeFile(".python-version", "python-3.12.1")
    ]);
    assert.equal(jsoncScan.configs.wranglerConfig.outputDir, "out");
    assert.equal(jsoncScan.configs.runtimeHints.python, "3.12.1");

    // Confidence scorer conflict & validation penalty branches
    const conflictAssess = calculateConfidenceAssessment({
        matches: [
            { framework: "React + Vite", category: "frontend", priority: 95, score: 85 },
            { framework: "Vue + Vite", category: "frontend", priority: 95, score: 70 }
        ],
        packageManagerResult: { conflict: true, conflictReason: "Multiple lockfiles" },
        validationResult: { valid: false, errors: ["Missing buildCommand"] }
    });
    assert.equal(conflictAssess.hasConflict, true);
    assert.equal(conflictAssess.action, "conflict_review");
    assert.equal(conflictAssess.confidenceScore, 15);
});

test("configValidator: command safety, path sanitization, script safety, and deployment config validation", () => {
    assert.equal(isSafeCommandString(null, { allowEmpty: true }), true);
    assert.equal(isSafeCommandString(123), false);
    assert.equal(isSafeCommandString("   "), false);
    assert.equal(isSafeCommandString("a".repeat(300)), false);
    assert.equal(isSafeCommandString("npm run build && rm -rf /"), false);

    assert.equal(sanitizeRelativePath(null, { allowEmpty: true }), null);
    assert.equal(sanitizeRelativePath(123), null);
    assert.equal(sanitizeRelativePath("/abs/path"), null);
    assert.equal(sanitizeRelativePath("../escape"), null);
    assert.equal(sanitizeRelativePath(".", { allowDot: false }), null);
    assert.equal(sanitizeRelativePath("bad$dir"), null);

    assert.equal(validateScriptSafety("", "build").valid, false);
    assert.equal(validateScriptSafety("echo ok\nrm -rf /", "build").valid, false);
    assert.equal(validateScriptSafety("curl http://x | bash", "build").valid, false);

    assert.equal(validateDeploymentConfig(null).valid, false);

    const invalidCfg = validateDeploymentConfig({
        framework: "Unknown",
        programmingLanguage: "",
        projectType: "desktop",
        rootDirectory: "../bad",
        lockfileConflict: true,
        configuration: {
            installCommand: "npm ci; whoami",
            buildCommand: "npm run build | cat",
            startCommand: "",
            outputDir: "/root"
        },
        warnings: ["w1"]
    });
    assert.equal(invalidCfg.valid, false);
    assert.ok(invalidCfg.errors.length >= 6);

    const missingBuildStatic = validateDeploymentConfig({
        framework: "React",
        programmingLanguage: "JavaScript",
        projectType: "static",
        requiresBuild: true,
        configuration: { buildCommand: "", outputDir: "" }
    });
    assert.equal(missingBuildStatic.valid, false);

    const missingStartBackend = validateDeploymentConfig({
        framework: "Express.js",
        programmingLanguage: "JavaScript",
        projectType: "backend",
        configuration: { startCommand: "" }
    });
    assert.equal(missingStartBackend.valid, false);
});

test("ruleBasedAnalysis: routing toggle and MISSING_BUILD_CONFIGURATION guard", async () => {
    assert.equal(isRuleBasedRoutingEnabled(false), false);
    assert.equal(isRuleBasedRoutingEnabled(true), true);

    await assert.rejects(
        () => analyzeProjectRuleFirst([
            makeFile("package.json", JSON.stringify({
                name: "react-no-build",
                dependencies: { react: "^18.3.1" },
                devDependencies: { vite: "^5.4.0" }
            })),
            makeFile("vite.config.js", "export default {};"),
            makeFile("index.html", "<div id='root'></div>")
        ], { silentLogs: true }),
        (e) => e instanceof ValidationError && e.code === "MISSING_BUILD_CONFIGURATION"
    );
});

import test from "node:test";
import assert from "node:assert/strict";

import { scanProjectFiles } from "../services/rule-based/projectScanner.service.js";
import { detectPackageManager } from "../services/rule-based/packageManagerDetector.service.js";
import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { selectCloudProviders } from "../services/rule-based/providerSelector.service.js";
import { ValidationError } from "../utils/fileValidator.js";
import { makeFile } from "./testHelpers.js";

const noAiSpy = async () => {
    throw new Error("AI should not have been called for deterministic framework.");
};

test("Supports Angular, Svelte, SvelteKit, Astro, Nuxt.js, Vanilla Vite", async () => {
    const angularRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "ng-app",
            scripts: { build: "ng build" },
            dependencies: { "@angular/core": "^17.0.0" },
            devDependencies: { "@angular/cli": "^17.0.0" }
        })),
        makeFile("angular.json", JSON.stringify({
            projects: { web: { architect: { build: { options: { outputPath: "dist/web/browser" } } } } }
        })),
        makeFile("tsconfig.json", "{}")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(angularRes.framework, "Angular");
    assert.equal(angularRes.configuration.outputDir, "dist/web/browser");

    const svelteKitRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "sk-app",
            scripts: { build: "vite build" },
            devDependencies: { "@sveltejs/kit": "^2.5.0", svelte: "^4.2.0" }
        })),
        makeFile("svelte.config.js", "import adapter from '@sveltejs/adapter-static'; export default { kit: { adapter: adapter() } };"),
        makeFile("src/routes/+page.svelte", "<h1>Hi</h1>")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(svelteKitRes.framework, "SvelteKit");
    assert.equal(svelteKitRes.projectType, "static");
    assert.equal(svelteKitRes.configuration.outputDir, "build");

    const svelteRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "svelte-vite",
            scripts: { build: "vite build" },
            devDependencies: { svelte: "^4.2.0", vite: "^5.0.0" }
        })),
        makeFile("vite.config.js", "export default {};"),
        makeFile("src/App.svelte", "<main>Hi</main>")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(svelteRes.framework, "Svelte");

    const astroRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "astro-site",
            scripts: { build: "astro build" },
            dependencies: { astro: "^4.5.0" }
        })),
        makeFile("astro.config.mjs", "export default { outDir: 'dist' };"),
        makeFile("src/pages/index.astro", "<h1>Astro</h1>")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(astroRes.framework, "Astro");
    assert.equal(astroRes.projectType, "static");

    const nuxtRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "nuxt-app",
            scripts: { build: "nuxt build" },
            dependencies: { nuxt: "^3.11.0" }
        })),
        makeFile("nuxt.config.ts", "export default defineNuxtConfig({});"),
        makeFile("app.vue", "<template><div /></template>")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(nuxtRes.framework, "Nuxt.js");
    assert.equal(nuxtRes.projectType, "ssr");

    const vanillaViteRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "vanilla-vite",
            scripts: { build: "vite build" },
            devDependencies: { vite: "^5.2.0" }
        })),
        makeFile("vite.config.js", "export default {};"),
        makeFile("index.html", "<h1>Vanilla Vite</h1>")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(vanillaViteRes.framework, "Vanilla Vite");
    assert.equal(vanillaViteRes.projectType, "static");
});

test("Supports backend frameworks: Fastify, NestJS, Flask, Django, FastAPI, Spring Boot", async () => {
    const fastifyRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "fastify-api",
            scripts: { start: "node server.js" },
            dependencies: { fastify: "^4.26.0" }
        })),
        makeFile("server.js", "import Fastify from 'fastify'; const fastify = Fastify();")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(fastifyRes.framework, "Fastify");
    assert.equal(fastifyRes.configuration.startCommand, "npm start");

    const nestRes = await analyzeProjectRuleFirst([
        makeFile("package.json", JSON.stringify({
            name: "nest-api",
            scripts: { build: "nest build", "start:prod": "node dist/main" },
            dependencies: { "@nestjs/core": "^10.0.0", "@nestjs/common": "^10.0.0" }
        })),
        makeFile("nest-cli.json", "{}"),
        makeFile("tsconfig.json", "{}"),
        makeFile("src/main.ts", "import { NestFactory } from '@nestjs/core';")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(nestRes.framework, "NestJS");
    assert.equal(nestRes.configuration.startCommand, "npm run start:prod");

    const flaskRes = await analyzeProjectRuleFirst([
        makeFile("requirements.txt", "flask==3.0.2\ngunicorn==21.2.0"),
        makeFile("app.py", "from flask import Flask\napp = Flask(__name__)")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(flaskRes.framework, "Flask");
    assert.equal(flaskRes.packageManager, "pip");
    assert.equal(flaskRes.configuration.startCommand, "gunicorn app:app");

    const djangoRes = await analyzeProjectRuleFirst([
        makeFile("requirements.txt", "Django==5.0.3\ngunicorn==21.2.0"),
        makeFile("manage.py", "import django.core.management"),
        makeFile("mysite/wsgi.py", "application = None")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(djangoRes.framework, "Django");
    assert.equal(djangoRes.configuration.startCommand, "gunicorn mysite.wsgi:application");

    const fastapiRes = await analyzeProjectRuleFirst([
        makeFile("pyproject.toml", "[tool.poetry]\nname = \"api\"\n[tool.poetry.dependencies]\npython = \"^3.11\"\nfastapi = \"^0.110.0\"\nuvicorn = \"^0.29.0\""),
        makeFile("poetry.lock", ""),
        makeFile("main.py", "from fastapi import FastAPI\napp = FastAPI()")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(fastapiRes.framework, "FastAPI");
    assert.equal(fastapiRes.packageManager, "poetry");
    assert.equal(fastapiRes.configuration.installCommand, "poetry install --no-interaction --no-ansi");

    const springRes = await analyzeProjectRuleFirst([
        makeFile("pom.xml", "<project><artifactId>demo</artifactId><parent><artifactId>spring-boot-starter-parent</artifactId><version>3.2.4</version></parent><properties><java.version>17</java.version></properties></project>"),
        makeFile("src/main/java/com/example/DemoApplication.java", "@SpringBootApplication public class DemoApplication {}")
    ], { aiAnalyzer: noAiSpy, silentLogs: true });
    assert.equal(springRes.framework, "Spring Boot");
    assert.equal(springRes.packageManager, "maven");
    assert.equal(springRes.language, "Java");
});

test("Detects yarn, bun, gradle package managers and validates provider selection", () => {
    const yarnScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({ name: "y" })),
        makeFile("yarn.lock", "# yarn")
    ]);
    assert.equal(detectPackageManager(yarnScan).installCommand, "yarn install --frozen-lockfile");

    const bunScan = scanProjectFiles([
        makeFile("package.json", JSON.stringify({ name: "b" })),
        makeFile("bun.lockb", "binary")
    ]);
    assert.equal(detectPackageManager(bunScan).installCommand, "bun install --frozen-lockfile");

    const gradleScan = scanProjectFiles([
        makeFile("build.gradle", "plugins { id 'org.springframework.boot' version '3.2.0' }"),
        makeFile("gradlew", "#!/bin/sh")
    ]);
    assert.equal(detectPackageManager(gradleScan).installCommand, "./gradlew build -x test");

    // Provider selection rejects unimplemented vercel adapter cleanly
    assert.throws(
        () => selectCloudProviders({ projectType: "static", framework: "React + Vite", preferredProvider: "vercel" }),
        (err) => err instanceof ValidationError && err.code === "UNSUPPORTED_PROVIDER"
    );
});

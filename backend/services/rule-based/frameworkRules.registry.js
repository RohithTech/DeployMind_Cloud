const getMergedDeps = (pkg) => ({
    ...(pkg?.dependencies || {}),
    ...(pkg?.devDependencies || {})
});

const getScripts = (pkg) =>
    pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};

const hasValidScript = (scripts, name) =>
    typeof scripts[name] === "string" && scripts[name].trim().length > 0;

const hasAnyFile = (scanResult, candidates) =>
    candidates.some((name) => Boolean(scanResult.getFile(name)));

const hasPathPrefix = (scanResult, prefixes) =>
    scanResult.projectStructure.some((rel) => {
        const lower = rel.toLowerCase();
        return prefixes.some((p) => lower.startsWith(p));
    });

const hasPythonDep = (scanResult, depName) => {
    const target = depName.toLowerCase();
    const inReq = scanResult.manifests.requirements.some((d) => d.name === target);
    const inPyproject = scanResult.manifests.pyproject?.dependencies?.includes(target) || false;
    return inReq || inPyproject;
};

const inferJsLanguage = (scanResult, deps) => {
    if (
        deps.typescript ||
        scanResult.configs.hasTsConfig ||
        (scanResult.sourceSignals.extCounts[".ts"] || 0) > 0 ||
        (scanResult.sourceSignals.extCounts[".tsx"] || 0) > 0
    ) {
        return "TypeScript";
    }
    return "JavaScript";
};

const findNodeEntryPoint = (scanResult, pkg) => {
    if (typeof pkg?.main === "string" && pkg.main.trim()) {
        const cleaned = pkg.main.trim().replace(/^\.\/+/, "");
        if (scanResult.getFile(cleaned)) {
            return cleaned;
        }
    }

    const candidates = [
        "server.js", "app.js", "index.js", "main.js",
        "src/server.js", "src/app.js", "src/index.js", "src/main.js",
        "server.ts", "app.ts", "index.ts", "src/server.ts", "src/app.ts", "src/index.ts", "src/main.ts"
    ];

    for (const candidate of candidates) {
        if (scanResult.getFile(candidate)) {
            return candidate;
        }
    }

    return null;
};

const findPythonEntryPoint = (scanResult, candidates) => {
    for (const candidate of candidates) {
        if (scanResult.getFile(candidate)) {
            return candidate;
        }
    }
    return null;
};

export const FRAMEWORK_RULES_REGISTRY = [
    // ========================
    // FRONTEND FRAMEWORKS
    // ========================
    {
        id: "nextjs",
        name: "Next.js",
        category: "frontend",
        priority: 98,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.next) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["NEXT_DEPENDENCY"];
            let score = 40;

            if (deps.react || deps["react-dom"]) {
                score += 15;
                matchedRules.push("REACT_DEPENDENCY");
            }

            if (scanResult.configs.nextConfigFile) {
                score += 15;
                matchedRules.push("NEXT_CONFIG");
            }

            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
                if (/\bnext\s+build\b/i.test(scripts.build)) {
                    score += 5;
                    matchedRules.push("NEXT_BUILD_SCRIPT");
                }
            }

            if (hasPathPrefix(scanResult, ["app/", "pages/", "src/app/", "src/pages/"])) {
                score += 15;
                matchedRules.push("NEXT_APP_OR_PAGES_DIR");
            }

            const isStaticExport = scanResult.configs.nextOutput === "export";
            const language = inferJsLanguage(scanResult, deps);
            if (language === "TypeScript") matchedRules.push("TYPESCRIPT_DETECTED");

            return {
                id: "nextjs",
                framework: "Next.js",
                frameworkVersion: deps.next,
                category: "frontend",
                language,
                projectType: isStaticExport ? "static" : "ssr",
                serviceType: isStaticExport ? "static_site" : "web_service",
                buildTool: "Next.js",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: isStaticExport
                    ? []
                    : ["Next.js server-side rendering requires a Node.js SSR runtime; static export (output: 'export') is required for static-only hosts."]
            };
        }
    },
    {
        id: "nuxtjs",
        name: "Nuxt.js",
        category: "frontend",
        priority: 97,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.nuxt) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["NUXT_DEPENDENCY"];
            let score = 45;

            if (scanResult.configs.nuxtConfigFile) {
                score += 20;
                matchedRules.push("NUXT_CONFIG");
            }

            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }

            if (
                hasAnyFile(scanResult, ["app.vue"]) ||
                hasPathPrefix(scanResult, ["pages/", "server/"]) ||
                (scanResult.sourceSignals.extCounts[".vue"] || 0) > 0
            ) {
                score += 20;
                matchedRules.push("NUXT_STRUCTURE");
            }

            const isStaticOnly = scanResult.configs.nuxtSsr === false || hasValidScript(scripts, "generate");
            return {
                id: "nuxtjs",
                framework: "Nuxt.js",
                frameworkVersion: deps.nuxt,
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: isStaticOnly ? "static" : "ssr",
                serviceType: isStaticOnly ? "static_site" : "web_service",
                buildTool: "Nuxt / Vite",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: isStaticOnly
                    ? []
                    : ["Nuxt.js SSR mode requires a Nitro/Node.js runtime unless configured for static generation."]
            };
        }
    },
    {
        id: "sveltekit",
        name: "SvelteKit",
        category: "frontend",
        priority: 96,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps["@sveltejs/kit"]) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["SVELTEKIT_DEPENDENCY"];
            let score = 45;

            if (deps.svelte) {
                score += 15;
                matchedRules.push("SVELTE_DEPENDENCY");
            }
            if (scanResult.configs.svelteConfigFile) {
                score += 15;
                matchedRules.push("SVELTE_CONFIG");
            }
            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }
            if (hasPathPrefix(scanResult, ["src/routes/"]) || (scanResult.sourceSignals.extCounts[".svelte"] || 0) > 0) {
                score += 10;
                matchedRules.push("SVELTEKIT_ROUTES");
            }

            const isStaticAdapter = scanResult.configs.svelteAdapter === "adapter-static";
            return {
                id: "sveltekit",
                framework: "SvelteKit",
                frameworkVersion: deps["@sveltejs/kit"],
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: isStaticAdapter ? "static" : "ssr",
                serviceType: isStaticAdapter ? "static_site" : "web_service",
                buildTool: "Vite",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: isStaticAdapter
                    ? []
                    : ["SvelteKit requires adapter-static for static hosts or an SSR adapter/Node runtime."]
            };
        }
    },
    {
        id: "react-vite",
        name: "React + Vite",
        category: "frontend",
        priority: 95,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (deps.next || deps.nuxt || deps.gatsby || deps.astro) return null;

            const hasReact = Boolean(deps.react || deps["react-dom"]);
            const hasVite = Boolean(
                deps.vite ||
                deps["@vitejs/plugin-react"] ||
                deps["@vitejs/plugin-react-swc"]
            );

            if (!hasReact || !hasVite) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["REACT_DEPENDENCY", "VITE_DEPENDENCY"];
            let score = 55;

            if (scanResult.configs.viteConfigFile) {
                score += 15;
                matchedRules.push("VITE_CONFIG");
            }

            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
                if (/\bvite\b/i.test(scripts.build)) {
                    score += 5;
                    matchedRules.push("VITE_BUILD_SCRIPT");
                }
            }

            const hasSourceEvidence =
                scanResult.sourceSignals.importSignals.includes("react") ||
                hasAnyFile(scanResult, ["index.html", "src/main.jsx", "src/main.tsx", "src/App.jsx", "src/App.tsx"]) ||
                (scanResult.sourceSignals.extCounts[".jsx"] || 0) > 0 ||
                (scanResult.sourceSignals.extCounts[".tsx"] || 0) > 0;

            if (hasSourceEvidence) {
                score += 15;
                matchedRules.push("REACT_SOURCE_EVIDENCE");
            }

            const language = inferJsLanguage(scanResult, deps);
            if (language === "TypeScript") matchedRules.push("TYPESCRIPT_DETECTED");

            return {
                id: "react-vite",
                framework: "React + Vite",
                frameworkVersion: deps.react || deps["react-dom"],
                category: "frontend",
                language,
                projectType: "static",
                serviceType: "static_site",
                buildTool: "Vite",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "create-react-app",
        name: "Create React App",
        category: "frontend",
        priority: 95,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            const hasReact = Boolean(deps.react || deps["react-dom"]);
            const hasReactScripts = Boolean(deps["react-scripts"]);
            if (!hasReact || !hasReactScripts) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["REACT_DEPENDENCY", "REACT_SCRIPTS_DEPENDENCY"];
            let score = 65;

            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }

            if (hasAnyFile(scanResult, ["public/index.html", "src/index.js", "src/index.tsx", "src/App.js", "src/App.tsx"])) {
                score += 20;
                matchedRules.push("CRA_PROJECT_STRUCTURE");
            }

            return {
                id: "create-react-app",
                framework: "Create React App",
                frameworkVersion: deps.react || deps["react-scripts"],
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "static",
                serviceType: "static_site",
                buildTool: "react-scripts (Webpack)",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "vue-vite",
        name: "Vue + Vite",
        category: "frontend",
        priority: 95,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (deps.nuxt) return null;

            const hasVue = Boolean(deps.vue);
            const hasVite = Boolean(deps.vite || deps["@vitejs/plugin-vue"]);
            if (!hasVue || !hasVite) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["VUE_DEPENDENCY", "VITE_DEPENDENCY"];
            let score = 55;

            if (scanResult.configs.viteConfigFile) {
                score += 15;
                matchedRules.push("VITE_CONFIG");
            }
            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }
            if (
                (scanResult.sourceSignals.extCounts[".vue"] || 0) > 0 ||
                scanResult.sourceSignals.importSignals.includes("vue") ||
                hasAnyFile(scanResult, ["index.html", "src/App.vue", "src/main.js", "src/main.ts"])
            ) {
                score += 15;
                matchedRules.push("VUE_SOURCE_EVIDENCE");
            }

            return {
                id: "vue-vite",
                framework: "Vue + Vite",
                frameworkVersion: deps.vue,
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "static",
                serviceType: "static_site",
                buildTool: "Vite",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "angular",
        name: "Angular",
        category: "frontend",
        priority: 94,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps["@angular/core"]) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["ANGULAR_CORE_DEPENDENCY"];
            let score = 45;

            if (scanResult.configs.angularConfigFile) {
                score += 25;
                matchedRules.push("ANGULAR_JSON_CONFIG");
            } else if (deps["@angular/cli"]) {
                score += 15;
                matchedRules.push("ANGULAR_CLI_DEPENDENCY");
            }

            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }

            if (
                scanResult.configs.hasTsConfig ||
                scanResult.sourceSignals.importSignals.includes("angular") ||
                hasAnyFile(scanResult, ["src/main.ts", "src/app/app.module.ts", "src/app/app.config.ts"])
            ) {
                score += 15;
                matchedRules.push("ANGULAR_SOURCE_EVIDENCE");
            }

            return {
                id: "angular",
                framework: "Angular",
                frameworkVersion: deps["@angular/core"],
                category: "frontend",
                language: "TypeScript",
                projectType: "static",
                serviceType: "static_site",
                buildTool: "Angular CLI",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "astro",
        name: "Astro",
        category: "frontend",
        priority: 93,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.astro) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["ASTRO_DEPENDENCY"];
            let score = 45;

            if (scanResult.configs.astroConfigFile) {
                score += 20;
                matchedRules.push("ASTRO_CONFIG");
            }
            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }
            if ((scanResult.sourceSignals.extCounts[".astro"] || 0) > 0 || hasPathPrefix(scanResult, ["src/pages/"])) {
                score += 20;
                matchedRules.push("ASTRO_SOURCE_EVIDENCE");
            }

            const isSsr = scanResult.configs.astroOutput === "server" || scanResult.configs.astroOutput === "hybrid";
            return {
                id: "astro",
                framework: "Astro",
                frameworkVersion: deps.astro,
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: isSsr ? "ssr" : "static",
                serviceType: isSsr ? "web_service" : "static_site",
                buildTool: "Astro (Vite)",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: isSsr
                    ? ["Astro server/hybrid output requires an SSR adapter and Node/edge runtime."]
                    : []
            };
        }
    },
    {
        id: "svelte",
        name: "Svelte",
        category: "frontend",
        priority: 85,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.svelte || deps["@sveltejs/kit"]) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["SVELTE_DEPENDENCY"];
            let score = 45;

            if (deps.vite || deps["@sveltejs/vite-plugin-svelte"]) {
                score += 20;
                matchedRules.push("VITE_DEPENDENCY");
            }
            if (scanResult.configs.viteConfigFile || scanResult.configs.svelteConfigFile) {
                score += 15;
                matchedRules.push("SVELTE_OR_VITE_CONFIG");
            }
            if (hasValidScript(scripts, "build")) {
                score += 10;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }
            if ((scanResult.sourceSignals.extCounts[".svelte"] || 0) > 0) {
                score += 10;
                matchedRules.push("SVELTE_SOURCE_FILES");
            }

            return {
                id: "svelte",
                framework: "Svelte",
                frameworkVersion: deps.svelte,
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "static",
                serviceType: "static_site",
                buildTool: deps.vite ? "Vite" : "Rollup / Bundler",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "vanilla-vite",
        name: "Vanilla Vite",
        category: "frontend",
        priority: 75,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.vite) return null;

            if (
                deps.react || deps["react-dom"] || deps.vue || deps.svelte ||
                deps["@angular/core"] || deps.astro || deps.next || deps.nuxt
            ) {
                return null;
            }

            const scripts = getScripts(pkg);
            const matchedRules = ["VITE_DEPENDENCY"];
            let score = 45;

            if (scanResult.configs.viteConfigFile) {
                score += 20;
                matchedRules.push("VITE_CONFIG");
            }
            if (hasValidScript(scripts, "build")) {
                score += 15;
                matchedRules.push("VALID_BUILD_SCRIPT");
            }
            if (scanResult.manifests.hasIndexHtml) {
                score += 20;
                matchedRules.push("INDEX_HTML_ENTRY");
            }

            return {
                id: "vanilla-vite",
                framework: "Vanilla Vite",
                frameworkVersion: deps.vite,
                category: "frontend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "static",
                serviceType: "static_site",
                buildTool: "Vite",
                requiresBuild: true,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },

    // ========================
    // BACKEND FRAMEWORKS
    // ========================
    {
        id: "nestjs",
        name: "NestJS",
        category: "backend",
        priority: 96,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps["@nestjs/core"]) return null;

            const scripts = getScripts(pkg);
            const matchedRules = ["NESTJS_CORE_DEPENDENCY"];
            let score = 45;

            if (deps["@nestjs/common"]) {
                score += 15;
                matchedRules.push("NESTJS_COMMON_DEPENDENCY");
            }
            if (hasAnyFile(scanResult, ["nest-cli.json", "src/main.ts", "src/app.module.ts"])) {
                score += 15;
                matchedRules.push("NESTJS_PROJECT_STRUCTURE");
            }
            if (hasValidScript(scripts, "start") || hasValidScript(scripts, "start:prod")) {
                score += 15;
                matchedRules.push("VALID_START_SCRIPT");
            }
            if (scanResult.configs.hasTsConfig || scanResult.sourceSignals.importSignals.includes("nestjs")) {
                score += 10;
                matchedRules.push("NESTJS_SOURCE_EVIDENCE");
            }

            return {
                id: "nestjs",
                framework: "NestJS",
                frameworkVersion: deps["@nestjs/core"],
                category: "backend",
                language: "TypeScript",
                projectType: "backend",
                serviceType: "web_service",
                buildTool: "Nest CLI / tsc",
                requiresBuild: hasValidScript(scripts, "build") || scanResult.configs.hasTsConfig,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "fastify",
        name: "Fastify",
        category: "backend",
        priority: 92,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.fastify || deps["@nestjs/core"]) return null;

            const scripts = getScripts(pkg);
            const entryPoint = findNodeEntryPoint(scanResult, pkg);
            const matchedRules = ["FASTIFY_DEPENDENCY"];
            let score = 45;

            if (entryPoint) {
                score += 20;
                matchedRules.push("NODE_ENTRY_POINT");
            }
            if (hasValidScript(scripts, "start")) {
                score += 20;
                matchedRules.push("VALID_START_SCRIPT");
            }
            if (scanResult.sourceSignals.importSignals.includes("fastify")) {
                score += 15;
                matchedRules.push("FASTIFY_IMPORT_SIGNAL");
            }

            return {
                id: "fastify",
                framework: "Fastify",
                frameworkVersion: deps.fastify,
                category: "backend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "backend",
                serviceType: "web_service",
                buildTool: scanResult.configs.hasTsConfig ? "tsc" : "None",
                requiresBuild: hasValidScript(scripts, "build"),
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "expressjs",
        name: "Express.js",
        category: "backend",
        priority: 90,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            if (!deps.express || deps["@nestjs/core"] || deps.next || deps.nuxt) return null;

            const scripts = getScripts(pkg);
            const entryPoint = findNodeEntryPoint(scanResult, pkg);
            const matchedRules = ["EXPRESS_DEPENDENCY"];
            let score = 45;

            if (entryPoint) {
                score += 20;
                matchedRules.push("NODE_ENTRY_POINT");
            }
            if (hasValidScript(scripts, "start")) {
                score += 20;
                matchedRules.push("VALID_START_SCRIPT");
            }
            if (scanResult.sourceSignals.importSignals.includes("express")) {
                score += 15;
                matchedRules.push("EXPRESS_IMPORT_SIGNAL");
            }

            return {
                id: "expressjs",
                framework: "Express.js",
                frameworkVersion: deps.express,
                category: "backend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "backend",
                serviceType: "web_service",
                buildTool: scanResult.configs.hasTsConfig ? "tsc" : "None",
                requiresBuild: hasValidScript(scripts, "build"),
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "django",
        name: "Django",
        category: "backend",
        priority: 95,
        evaluate: (scanResult) => {
            const hasManagePy = scanResult.manifests.hasManagePy;
            const hasDjangoDep = hasPythonDep(scanResult, "django");
            if (!hasManagePy && !hasDjangoDep) return null;

            const matchedRules = [];
            let score = 0;

            if (hasManagePy) {
                score += 35;
                matchedRules.push("DJANGO_MANAGE_PY");
            }
            if (hasDjangoDep) {
                score += 35;
                matchedRules.push("DJANGO_DEPENDENCY");
            }
            if (
                scanResult.projectStructure.some((p) => /(?:settings|wsgi|asgi)\.py$/i.test(p))
            ) {
                score += 15;
                matchedRules.push("DJANGO_SETTINGS_OR_WSGI");
            }
            if (scanResult.sourceSignals.importSignals.includes("django")) {
                score += 15;
                matchedRules.push("DJANGO_IMPORT_SIGNAL");
            }

            const djangoDep = scanResult.manifests.requirements.find((d) => d.name === "django");
            return {
                id: "django",
                framework: "Django",
                frameworkVersion: djangoDep ? djangoDep.version : null,
                category: "backend",
                language: "Python",
                projectType: "backend",
                serviceType: "web_service",
                buildTool: "None",
                requiresBuild: false,
                entryPoint: hasManagePy ? "manage.py" : null,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "fastapi",
        name: "FastAPI",
        category: "backend",
        priority: 94,
        evaluate: (scanResult) => {
            if (!hasPythonDep(scanResult, "fastapi")) return null;

            const matchedRules = ["FASTAPI_DEPENDENCY"];
            let score = 45;

            if (hasPythonDep(scanResult, "uvicorn") || hasPythonDep(scanResult, "gunicorn")) {
                score += 20;
                matchedRules.push("ASGI_SERVER_DEPENDENCY");
            }

            const entryPoint = findPythonEntryPoint(scanResult, ["main.py", "app.py", "app/main.py", "src/main.py"]);
            if (entryPoint) {
                score += 15;
                matchedRules.push("PYTHON_ENTRY_POINT");
            }
            if (scanResult.sourceSignals.importSignals.includes("fastapi")) {
                score += 20;
                matchedRules.push("FASTAPI_IMPORT_SIGNAL");
            }

            const dep = scanResult.manifests.requirements.find((d) => d.name === "fastapi");
            return {
                id: "fastapi",
                framework: "FastAPI",
                frameworkVersion: dep ? dep.version : null,
                category: "backend",
                language: "Python",
                projectType: "backend",
                serviceType: "web_service",
                buildTool: "None",
                requiresBuild: false,
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "flask",
        name: "Flask",
        category: "backend",
        priority: 92,
        evaluate: (scanResult) => {
            if (!hasPythonDep(scanResult, "flask")) return null;

            const matchedRules = ["FLASK_DEPENDENCY"];
            let score = 45;

            const entryPoint = findPythonEntryPoint(scanResult, ["app.py", "main.py", "wsgi.py", "server.py", "run.py"]);
            if (entryPoint) {
                score += 25;
                matchedRules.push("PYTHON_ENTRY_POINT");
            }
            if (scanResult.sourceSignals.importSignals.includes("flask")) {
                score += 20;
                matchedRules.push("FLASK_IMPORT_SIGNAL");
            }
            if (hasPythonDep(scanResult, "gunicorn") || scanResult.configs.dockerfile) {
                score += 10;
                matchedRules.push("PRODUCTION_SERVER_CONFIG");
            }

            const dep = scanResult.manifests.requirements.find((d) => d.name === "flask");
            return {
                id: "flask",
                framework: "Flask",
                frameworkVersion: dep ? dep.version : null,
                category: "backend",
                language: "Python",
                projectType: "backend",
                serviceType: "web_service",
                buildTool: "None",
                requiresBuild: false,
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "spring-boot",
        name: "Spring Boot",
        category: "backend",
        priority: 95,
        evaluate: (scanResult) => {
            const pom = scanResult.manifests.pomXml;
            const gradle = scanResult.manifests.buildGradle;
            const isSpring = Boolean(pom?.hasSpringBoot || gradle?.hasSpringBoot);
            if (!isSpring) return null;

            const matchedRules = ["SPRING_BOOT_DEPENDENCY"];
            let score = 55;

            if (pom) matchedRules.push("MAVEN_POM_XML");
            if (gradle) matchedRules.push("GRADLE_BUILD_FILE");

            if (hasAnyFile(scanResult, ["mvnw", "gradlew"]) || pom?.javaVersion || gradle?.javaVersion) {
                score += 15;
                matchedRules.push("JAVA_TOOLCHAIN_CONFIG");
            }

            if (
                scanResult.sourceSignals.importSignals.includes("spring-boot") ||
                hasPathPrefix(scanResult, ["src/main/java/", "src/main/kotlin/"])
            ) {
                score += 30;
                matchedRules.push("SPRING_BOOT_SOURCE_EVIDENCE");
            }

            const entryPoint = scanResult.projectStructure.find((p) => /Application\.(java|kt)$/i.test(p)) || null;
            return {
                id: "spring-boot",
                framework: "Spring Boot",
                frameworkVersion: pom?.springBootVersion || gradle?.springBootVersion || null,
                category: "backend",
                language: (scanResult.sourceSignals.extCounts[".kt"] || 0) > 0 ? "Kotlin" : "Java",
                projectType: "backend",
                serviceType: "web_service",
                buildTool: pom ? "Maven" : "Gradle",
                requiresBuild: true,
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },

    // ========================
    // GENERIC / BASELINE RULES
    // ========================
    {
        id: "nodejs",
        name: "Node.js",
        category: "backend",
        priority: 50,
        evaluate: (scanResult) => {
            const pkg = scanResult.manifests.packageJson;
            if (!pkg) return null;

            const deps = getMergedDeps(pkg);
            // Defer if any specific JS framework dependency is present (or unknown non-server lib)
            const hasKnownFramework = Boolean(
                deps.next || deps.nuxt || deps.react || deps["react-dom"] ||
                deps.vue || deps.svelte || deps["@sveltejs/kit"] || deps["@angular/core"] ||
                deps.astro || deps.vite || deps["@nestjs/core"] || deps.express || deps.fastify
            );
            if (hasKnownFramework) return null;

            const scripts = getScripts(pkg);
            const entryPoint = findNodeEntryPoint(scanResult, pkg);
            const hasStart = hasValidScript(scripts, "start");
            const hasNodeHttp = scanResult.sourceSignals.importSignals.includes("node-http");
            const hasKoaOrHapi = Boolean(deps.koa || deps["@hapi/hapi"] || deps.hono);

            if (!entryPoint && !hasStart && !hasNodeHttp && !hasKoaOrHapi) {
                return null;
            }

            const matchedRules = ["PACKAGE_JSON_PRESENT"];
            let score = 25;

            if (entryPoint) {
                score += 25;
                matchedRules.push("NODE_ENTRY_POINT");
            }
            if (hasStart) {
                score += 25;
                matchedRules.push("VALID_START_SCRIPT");
            }
            if (hasNodeHttp || hasKoaOrHapi) {
                score += 20;
                matchedRules.push("NODE_SERVER_SIGNAL");
            }

            return {
                id: "nodejs",
                framework: "Node.js",
                frameworkVersion: pkg.engines?.node || null,
                category: "backend",
                language: inferJsLanguage(scanResult, deps),
                projectType: "backend",
                serviceType: "web_service",
                buildTool: scanResult.configs.hasTsConfig ? "tsc" : "None",
                requiresBuild: hasValidScript(scripts, "build"),
                entryPoint,
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    },
    {
        id: "html-css-js",
        name: "HTML/CSS/JS",
        category: "frontend",
        priority: 40,
        evaluate: (scanResult) => {
            if (scanResult.manifests.hasPackageJson) return null;
            if (
                scanResult.manifests.hasRequirementsTxt ||
                scanResult.manifests.hasPyprojectToml ||
                scanResult.manifests.hasManagePy ||
                scanResult.manifests.hasPomXml ||
                scanResult.manifests.hasBuildGradle
            ) {
                return null;
            }

            if (!scanResult.manifests.hasIndexHtml) {
                return null;
            }

            const matchedRules = ["INDEX_HTML_ENTRY", "NO_PACKAGE_JSON_STATIC"];
            let score = 70;

            const hasWebAssets =
                (scanResult.sourceSignals.extCounts[".html"] || 0) > 0 &&
                ((scanResult.sourceSignals.extCounts[".css"] || 0) > 0 ||
                    (scanResult.sourceSignals.extCounts[".js"] || 0) > 0 ||
                    (scanResult.sourceSignals.extCounts[".html"] || 0) >= 1);

            if (hasWebAssets) {
                score += 25;
                matchedRules.push("STATIC_WEB_ASSETS");
            }

            if ((scanResult.sourceSignals.extCounts[".html"] || 0) > 0) {
                score += 5;
            }

            return {
                id: "html-css-js",
                framework: "HTML/CSS/JS",
                frameworkVersion: null,
                category: "frontend",
                language: "HTML/CSS/JavaScript",
                projectType: "static",
                serviceType: "static_site",
                buildTool: "None",
                requiresBuild: false,
                entryPoint: "index.html",
                score: Math.min(score, 100),
                matchedRules,
                warnings: []
            };
        }
    }
];

export const evaluateFrameworkRules = (scanResult, registry = FRAMEWORK_RULES_REGISTRY) => {
    const matches = [];

    for (const rule of registry) {
        const result = rule.evaluate(scanResult);
        if (result) {
            matches.push({
                ...result,
                priority: rule.priority
            });
        }
    }

    matches.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return b.score - a.score;
    });

    return matches;
};

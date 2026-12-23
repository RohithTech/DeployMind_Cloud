import path from "node:path";

import { ValidationError } from "../../utils/fileValidator.js";
import { sanitizeEnvironmentVariableNames, sanitizeRelativePath } from "../../utils/configValidator.js";

const SCANNER_EXCLUDED_DIRS = new Set([
    "node_modules",
    ".git",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".output",
    ".svelte-kit",
    ".astro",
    ".angular",
    ".cache",
    ".vite",
    "coverage",
    "__macosx",
    "__pycache__",
    ".venv",
    "venv",
    "env",
    ".pytest_cache",
    "target",
    ".gradle",
    ".idea",
    ".vscode",
    ".tmp",
    ".temp",
    ".vercel",
    ".netlify"
]);

const SCANNER_SENSITIVE_PATTERNS = [
    /^\.env$/i,
    /^\.env\.(?!example$|sample$|template$).+/i,
    /\.(pem|key|p12|pfx|crt|cer|der)$/i,
    /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
    /^\.(npmrc|pypirc|netrc|dockercfg)$/i,
    /^(credentials|secrets?|service[-_]?account.*)\.(json|ya?ml|toml|ini|txt)$/i
];

const BINARY_EXTS = new Set([
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tiff",
    ".woff", ".woff2", ".ttf", ".eot", ".otf",
    ".mp3", ".mp4", ".wav", ".ogg", ".webm",
    ".pdf", ".zip", ".gz", ".tar", ".tgz", ".rar", ".7z",
    ".exe", ".dll", ".so", ".dylib", ".wasm", ".jar", ".class", ".pyc"
]);

const MANIFEST_BASENAMES = new Set([
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "manage.py",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "index.html"
]);

const LOCKFILE_BASENAMES = new Set([
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "poetry.lock",
    "pipfile.lock"
]);

const IGNORED_ENV_NAMES = new Set([
    "NODE_ENV",
    "PORT",
    "HOST",
    "PWD",
    "PATH",
    "HOME",
    "USER",
    "SHELL",
    "TMPDIR",
    "CI",
    "PUBLIC_URL",
    "BASE_URL",
    "MODE",
    "DEV",
    "PROD",
    "SSR"
]);

const SOURCE_CODE_EXTS = new Set([
    ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
    ".vue", ".svelte", ".astro", ".py", ".java", ".kt",
    ".html", ".htm", ".css", ".scss"
]);

const normalizePosixPath = (rawPath) =>
    String(rawPath || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");

export const isExcludedScannerPath = (relativePosixPath) => {
    const segments = normalizePosixPath(relativePosixPath).split("/").filter(Boolean);
    if (segments.length === 0) {
        return true;
    }

    for (let i = 0; i < segments.length; i += 1) {
        const segLower = segments[i].toLowerCase();
        if (SCANNER_EXCLUDED_DIRS.has(segLower)) {
            return true;
        }
    }

    const fileName = segments[segments.length - 1];
    return SCANNER_SENSITIVE_PATTERNS.some((pattern) => pattern.test(fileName));
};

const isTextFile = (file) => {
    if (!file || !file.content) {
        return false;
    }
    const ext = path.posix.extname(file.relativePath).toLowerCase();
    if (BINARY_EXTS.has(ext)) {
        return false;
    }
    if (Buffer.isBuffer(file.content)) {
        return !file.content.includes(0x00);
    }
    return typeof file.content === "string";
};

const readTextSafe = (file, maxChars = 64000) => {
    if (!file || !isTextFile(file)) {
        return "";
    }
    const text = Buffer.isBuffer(file.content)
        ? file.content.toString("utf8")
        : String(file.content);
    return text.slice(0, maxChars);
};

const buildFileMap = (files) => {
    const map = new Map();
    for (const file of files) {
        const normalized = normalizePosixPath(file.relativePath);
        if (!normalized) continue;
        map.set(normalized.toLowerCase(), {
            ...file,
            relativePath: normalized
        });
    }
    return map;
};

const getScopedFile = (fileMap, rootDir, relPath) => {
    const cleanRoot = rootDir && rootDir !== "." ? normalizePosixPath(rootDir) : "";
    const joined = cleanRoot ? `${cleanRoot}/${relPath}` : relPath;
    return fileMap.get(joined.toLowerCase()) || null;
};

const findManifestDirectories = (files) => {
    const dirMap = new Map();

    for (const file of files) {
        const normalized = normalizePosixPath(file.relativePath);
        const parts = normalized.split("/").filter(Boolean);
        if (parts.length === 0) continue;

        const base = parts[parts.length - 1].toLowerCase();
        if (!MANIFEST_BASENAMES.has(base)) {
            continue;
        }

        const dir = parts.length === 1 ? "." : parts.slice(0, -1).join("/");
        if (!dirMap.has(dir)) {
            dirMap.set(dir, new Set());
        }
        dirMap.get(dir).add(base);
    }

    return dirMap;
};

export const detectProjectRoot = (files, explicitRootDir = null) => {
    if (explicitRootDir && explicitRootDir !== ".") {
        const safe = sanitizeRelativePath(explicitRootDir, { allowDot: true });
        if (safe) return safe;
    }

    const manifestDirs = findManifestDirectories(files);

    if (manifestDirs.has(".")) {
        return ".";
    }

    // Ignore public/index.html as a standalone root if parent has package.json, etc.
    const candidateDirs = [...manifestDirs.keys()].filter((dir) => {
        const manifests = manifestDirs.get(dir);
        if (dir.toLowerCase() === "public" && manifests.size === 1 && manifests.has("index.html")) {
            return false;
        }
        return true;
    });

    if (candidateDirs.length === 1) {
        return candidateDirs[0];
    }

    // Check if all files share a single top-level parent wrapper directory
    const topDirs = new Set();
    let hasRootFiles = false;
    for (const file of files) {
        const parts = normalizePosixPath(file.relativePath).split("/").filter(Boolean);
        if (parts.length === 1) {
            const lower = parts[0].toLowerCase();
            if (lower !== ".ds_store" && lower !== "readme.md" && lower !== ".gitignore") {
                hasRootFiles = true;
            }
        } else if (parts.length > 1) {
            topDirs.add(parts[0]);
        }
    }

    if (!hasRootFiles && topDirs.size === 1) {
        const wrapper = [...topDirs][0];
        if (!SCANNER_EXCLUDED_DIRS.has(wrapper.toLowerCase())) {
            // Only unwrap if sub-apps inside wrapper are not themselves a multi-service monorepo
            return wrapper;
        }
    }

    return ".";
};

const stripJsonComments = (raw) =>
    raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/,\s*([}\]])/g, "$1");

const parseJsonFileStrict = (file, errorCode, label) => {
    const raw = readTextSafe(file, 512000);
    if (!raw.trim()) {
        throw new ValidationError(
            `Invalid ${label}: file is empty.`,
            400,
            errorCode
        );
    }

    try {
        return JSON.parse(raw);
    } catch {
        throw new ValidationError(
            `Invalid ${label}: failed to parse JSON syntax.`,
            400,
            errorCode
        );
    }
};

const parseJsonLenient = (file) => {
    if (!file) return null;
    const raw = readTextSafe(file, 256000);
    if (!raw.trim()) return null;
    try {
        return JSON.parse(stripJsonComments(raw));
    } catch {
        return null;
    }
};

const parseRequirementsTxt = (file) => {
    if (!file) return [];
    const text = readTextSafe(file, 128000);
    const deps = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.split("#")[0].trim();
        if (!line || line.startsWith("-")) continue;
        const match = line.match(/^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*([=<>!~]=?.+)?$/);
        if (match) {
            deps.push({
                name: match[1].toLowerCase(),
                rawName: match[1],
                version: match[2] ? match[2].trim() : "*"
            });
        }
    }
    return deps;
};

const parsePyprojectToml = (file) => {
    if (!file) return null;
    const text = readTextSafe(file, 128000);
    const isPoetry = /\[tool\.poetry\]/i.test(text);
    const pythonMatch = text.match(/requires-python\s*=\s*["']([^"']+)["']/i)
        || text.match(/python\s*=\s*["']([^"']+)["']/i);
    const nameMatch = text.match(/^\s*name\s*=\s*["']([^"']+)["']/m);

    const depNames = new Set();
    const depMatches = text.matchAll(/["']([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?(?:[=<>!~]+[^"']+)?["']/g);
    for (const m of depMatches) {
        depNames.add(m[1].toLowerCase());
    }

    // Also capture poetry table keys like `fastapi = "^0.110.0"`
    const poetryLines = text.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/gm);
    for (const m of poetryLines) {
        const key = m[1].toLowerCase();
        if (!["name", "version", "description", "authors", "readme", "license", "requires-python"].includes(key)) {
            depNames.add(key);
        }
    }

    return {
        isPoetry,
        name: nameMatch ? nameMatch[1] : null,
        pythonVersion: pythonMatch ? pythonMatch[1] : null,
        dependencies: [...depNames]
    };
};

const parsePomXml = (file) => {
    if (!file) return null;
    const text = readTextSafe(file, 256000);
    const hasSpringBoot = /spring-boot-starter/i.test(text);
    const hasSpringWeb = /spring-boot-starter-web/i.test(text);
    const javaVersionMatch = text.match(/<java\.version>\s*([^<\s]+)\s*<\/java\.version>/i)
        || text.match(/<maven\.compiler\.source>\s*([^<\s]+)\s*<\/maven\.compiler\.source>/i);
    const artifactMatch = text.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i);
    const springVersionMatch = text.match(/<parent>[\s\S]*?spring-boot-starter-parent[\s\S]*?<version>\s*([^<\s]+)\s*<\/version>/i);

    return {
        hasSpringBoot,
        hasSpringWeb,
        javaVersion: javaVersionMatch ? javaVersionMatch[1] : null,
        artifactId: artifactMatch ? artifactMatch[1] : null,
        springBootVersion: springVersionMatch ? springVersionMatch[1] : null
    };
};

const parseBuildGradle = (file) => {
    if (!file) return null;
    const text = readTextSafe(file, 256000);
    const hasSpringBoot = /org\.springframework\.boot|spring-boot-starter/i.test(text);
    const javaMatch = text.match(/(?:sourceCompatibility|JavaVersion\.VERSION_|languageVersion\.set\(JavaLanguageVersion\.of\()\s*['"]?(\d+)['"]?/i);
    const springMatch = text.match(/org\.springframework\.boot['"]\s*version\s*['"]([^'"]+)['"]/i);

    return {
        hasSpringBoot,
        javaVersion: javaMatch ? javaMatch[1] : null,
        springBootVersion: springMatch ? springMatch[1] : null
    };
};

const parseEnvExampleNames = (scopedFiles) => {
    const envNames = [];
    for (const file of scopedFiles) {
        const base = path.posix.basename(file.relativePath).toLowerCase();
        if (base === ".env.example" || base === ".env.sample" || base === ".env.template") {
            const text = readTextSafe(file, 32000);
            for (const line of text.split(/\r?\n/)) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith("#")) continue;
                const eqIdx = trimmed.indexOf("=");
                const key = (eqIdx === -1 ? trimmed : trimmed.slice(0, eqIdx)).trim();
                if (key) {
                    envNames.push(key);
                }
            }
        }
    }
    return sanitizeEnvironmentVariableNames(envNames);
};

const parseStaticFrameworkConfigs = (fileMap, rootDir) => {
    const configs = {
        viteOutDir: null,
        viteHasProxy: false,
        nextOutput: null,
        nextDistDir: null,
        astroOutDir: null,
        astroOutput: null,
        svelteAdapter: null,
        nuxtSsr: null,
        angularProjectName: null,
        angularOutputPath: null,
        hasTsConfig: false,
        vercelConfig: null,
        renderYaml: null,
        wranglerConfig: null,
        dockerfile: null,
        runtimeHints: {}
    };

    const viteFiles = ["vite.config.js", "vite.config.mjs", "vite.config.cjs", "vite.config.ts"];
    for (const name of viteFiles) {
        const file = getScopedFile(fileMap, rootDir, name);
        if (file) {
            const src = readTextSafe(file);
            const outMatch = src.match(/outDir\s*:\s*["']([^"']+)["']/);
            if (outMatch && outMatch[1]) {
                const safe = sanitizeRelativePath(outMatch[1], { allowDot: false });
                if (safe) configs.viteOutDir = safe;
            }
            if (/\bproxy\s*:\s*\{/.test(src)) {
                configs.viteHasProxy = true;
            }
            configs.viteConfigFile = name;
            break;
        }
    }

    const nextFiles = ["next.config.js", "next.config.mjs", "next.config.cjs", "next.config.ts"];
    for (const name of nextFiles) {
        const file = getScopedFile(fileMap, rootDir, name);
        if (file) {
            const src = readTextSafe(file);
            const outputMatch = src.match(/output\s*:\s*["'](export|standalone)["']/);
            if (outputMatch) configs.nextOutput = outputMatch[1];
            const distMatch = src.match(/distDir\s*:\s*["']([^"']+)["']/);
            if (distMatch && distMatch[1]) {
                const safe = sanitizeRelativePath(distMatch[1], { allowDot: false });
                if (safe) configs.nextDistDir = safe;
            }
            configs.nextConfigFile = name;
            break;
        }
    }

    const astroFiles = ["astro.config.mjs", "astro.config.js", "astro.config.ts"];
    for (const name of astroFiles) {
        const file = getScopedFile(fileMap, rootDir, name);
        if (file) {
            const src = readTextSafe(file);
            const outMatch = src.match(/outDir\s*:\s*["']([^"']+)["']/);
            if (outMatch && outMatch[1]) {
                const safe = sanitizeRelativePath(outMatch[1], { allowDot: false });
                if (safe) configs.astroOutDir = safe;
            }
            const modeMatch = src.match(/output\s*:\s*["'](static|server|hybrid)["']/);
            if (modeMatch) configs.astroOutput = modeMatch[1];
            configs.astroConfigFile = name;
            break;
        }
    }

    const svelteFiles = ["svelte.config.js", "svelte.config.mjs", "svelte.config.ts"];
    for (const name of svelteFiles) {
        const file = getScopedFile(fileMap, rootDir, name);
        if (file) {
            const src = readTextSafe(file);
            const adapterMatch = src.match(/@sveltejs\/(adapter-[a-z0-9-]+)/i);
            configs.svelteAdapter = adapterMatch ? adapterMatch[1] : "unknown";
            configs.svelteConfigFile = name;
            break;
        }
    }

    const nuxtFiles = ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"];
    for (const name of nuxtFiles) {
        const file = getScopedFile(fileMap, rootDir, name);
        if (file) {
            const src = readTextSafe(file);
            const ssrMatch = src.match(/\bssr\s*:\s*(true|false)\b/);
            if (ssrMatch) configs.nuxtSsr = ssrMatch[1] === "true";
            configs.nuxtConfigFile = name;
            break;
        }
    }

    const angularFile = getScopedFile(fileMap, rootDir, "angular.json");
    if (angularFile) {
        const parsed = parseJsonLenient(angularFile);
        if (parsed && parsed.projects && typeof parsed.projects === "object") {
            const projectNames = Object.keys(parsed.projects);
            if (projectNames.length > 0) {
                const projName = parsed.defaultProject || projectNames[0];
                configs.angularProjectName = projName;
                const proj = parsed.projects[projName];
                const rawOutput = proj?.architect?.build?.options?.outputPath;
                if (typeof rawOutput === "string") {
                    const safe = sanitizeRelativePath(rawOutput, { allowDot: false });
                    if (safe) configs.angularOutputPath = safe;
                } else if (rawOutput && typeof rawOutput === "object" && typeof rawOutput.base === "string") {
                    const safe = sanitizeRelativePath(rawOutput.base, { allowDot: false });
                    if (safe) configs.angularOutputPath = safe;
                }
            }
        }
        configs.angularConfigFile = "angular.json";
    }

    if (getScopedFile(fileMap, rootDir, "tsconfig.json")) {
        configs.hasTsConfig = true;
    }

    const vercelFile = getScopedFile(fileMap, rootDir, "vercel.json");
    if (vercelFile) {
        const parsed = parseJsonLenient(vercelFile);
        if (parsed && typeof parsed === "object") {
            configs.vercelConfig = {
                buildCommand: typeof parsed.buildCommand === "string" ? parsed.buildCommand : null,
                outputDirectory: typeof parsed.outputDirectory === "string"
                    ? sanitizeRelativePath(parsed.outputDirectory, { allowDot: true })
                    : null,
                installCommand: typeof parsed.installCommand === "string" ? parsed.installCommand : null,
                framework: typeof parsed.framework === "string" ? parsed.framework : null
            };
        }
    }

    const renderFile = getScopedFile(fileMap, rootDir, "render.yaml") || getScopedFile(fileMap, rootDir, "render.yml");
    if (renderFile) {
        const text = readTextSafe(renderFile);
        const buildMatch = text.match(/^\s*buildCommand\s*:\s*(.+)$/m);
        const pubMatch = text.match(/^\s*staticPublishPath\s*:\s*(.+)$/m);
        const startMatch = text.match(/^\s*startCommand\s*:\s*(.+)$/m);
        const typeMatch = text.match(/^\s*-?\s*type\s*:\s*(.+)$/m);
        const cleanVal = (m) => (m && m[1] ? m[1].trim().replace(/^["']|["']$/g, "") : null);
        configs.renderYaml = {
            type: cleanVal(typeMatch),
            buildCommand: cleanVal(buildMatch),
            staticPublishPath: cleanVal(pubMatch) ? sanitizeRelativePath(cleanVal(pubMatch), { allowDot: true }) : null,
            startCommand: cleanVal(startMatch)
        };
    }

    const wranglerToml = getScopedFile(fileMap, rootDir, "wrangler.toml");
    const wranglerJsonc = getScopedFile(fileMap, rootDir, "wrangler.jsonc");
    if (wranglerToml) {
        const text = readTextSafe(wranglerToml);
        const outMatch = text.match(/pages_build_output_dir\s*=\s*["']([^"']+)["']/);
        configs.wranglerConfig = {
            file: "wrangler.toml",
            outputDir: outMatch ? sanitizeRelativePath(outMatch[1], { allowDot: true }) : null
        };
    } else if (wranglerJsonc) {
        const parsed = parseJsonLenient(wranglerJsonc);
        configs.wranglerConfig = {
            file: "wrangler.jsonc",
            outputDir: parsed && typeof parsed.pages_build_output_dir === "string"
                ? sanitizeRelativePath(parsed.pages_build_output_dir, { allowDot: true })
                : null
        };
    }

    const dockerfile = getScopedFile(fileMap, rootDir, "Dockerfile");
    if (dockerfile) {
        const text = readTextSafe(dockerfile);
        const fromMatch = text.match(/^\s*FROM\s+([^\s]+)/im);
        const exposeMatch = text.match(/^\s*EXPOSE\s+(\d+)/im);
        const cmdMatch = text.match(/^\s*(?:CMD|ENTRYPOINT)\s+(.+)$/im);
        configs.dockerfile = {
            baseImage: fromMatch ? fromMatch[1] : null,
            exposedPort: exposeMatch ? Number(exposeMatch[1]) : null,
            cmd: cmdMatch ? cmdMatch[1].trim() : null
        };
    }

    const nvmrc = getScopedFile(fileMap, rootDir, ".nvmrc") || getScopedFile(fileMap, rootDir, ".node-version");
    if (nvmrc) {
        const ver = readTextSafe(nvmrc, 100).trim().replace(/^v/, "");
        if (ver) configs.runtimeHints.node = ver;
    }

    const pyVer = getScopedFile(fileMap, rootDir, ".python-version") || getScopedFile(fileMap, rootDir, "runtime.txt");
    if (pyVer) {
        const ver = readTextSafe(pyVer, 100).trim().replace(/^python-/i, "");
        if (ver) configs.runtimeHints.python = ver;
    }

    return configs;
};

const scanSourceSignals = (scopedFiles, { deep = false } = {}) => {
    const extCounts = {};
    const topDirs = new Set();
    const allDirs = new Set();
    const entryPoints = [];
    const importSignals = new Set();
    const codeEnvVars = [];

    const candidateEntries = new Set([
        "index.html", "public/index.html",
        "index.js", "server.js", "app.js", "main.js",
        "index.ts", "server.ts", "app.ts", "main.ts",
        "src/index.js", "src/index.jsx", "src/index.ts", "src/index.tsx",
        "src/main.js", "src/main.jsx", "src/main.ts", "src/main.tsx",
        "src/app.js", "src/app.jsx", "src/app.ts", "src/app.tsx",
        "src/server.js", "src/server.ts",
        "manage.py", "app.py", "main.py", "server.py", "wsgi.py", "asgi.py"
    ]);

    const filesToInspect = [];

    for (const file of scopedFiles) {
        const rel = file.relativePath;
        const lower = rel.toLowerCase();
        const ext = path.posix.extname(lower);
        if (ext) {
            extCounts[ext] = (extCounts[ext] || 0) + 1;
        }

        const parts = rel.split("/").filter(Boolean);
        if (parts.length > 1) {
            topDirs.add(parts[0].toLowerCase());
            for (let i = 0; i < parts.length - 1; i += 1) {
                allDirs.add(parts.slice(0, i + 1).join("/").toLowerCase());
            }
        }

        if (candidateEntries.has(lower) || /Application\.java$/i.test(rel)) {
            entryPoints.push(rel);
        }

        if (SOURCE_CODE_EXTS.has(ext) && isTextFile(file)) {
            const isPriority = candidateEntries.has(lower) || parts.length <= 2 || /Application\.java$/i.test(rel);
            if (deep || isPriority) {
                filesToInspect.push(file);
            }
        }
    }

    const maxInspectCount = deep ? 40 : 12;
    for (const file of filesToInspect.slice(0, maxInspectCount)) {
        const content = readTextSafe(file, 24000);
        if (!content) continue;

        if (/\bfrom\s+["']react["']|require\(["']react["']\)|ReactDOM|createRoot/i.test(content)) {
            importSignals.add("react");
        }
        if (/\bfrom\s+["']vue["']|createApp\(/i.test(content)) {
            importSignals.add("vue");
        }
        if (/\bfrom\s+["']@angular\/core["']|platformBrowserDynamic|bootstrapApplication/i.test(content)) {
            importSignals.add("angular");
        }
        if (/\bexpress\(\)|require\(["']express["']\)|from\s+["']express["']/i.test(content)) {
            importSignals.add("express");
        }
        if (/\bfastify\(|require\(["']fastify["']\)|from\s+["']fastify["']/i.test(content)) {
            importSignals.add("fastify");
        }
        if (/NestFactory|@nestjs\/core/i.test(content)) {
            importSignals.add("nestjs");
        }
        if (/http\.createServer|https\.createServer/i.test(content)) {
            importSignals.add("node-http");
        }
        if (/\bfrom\s+flask\s+import|Flask\(__name__\)/i.test(content)) {
            importSignals.add("flask");
        }
        if (/\bfrom\s+fastapi\s+import|FastAPI\(/i.test(content)) {
            importSignals.add("fastapi");
        }
        if (/django\.core|DJANGO_SETTINGS_MODULE|execute_from_command_line/i.test(content)) {
            importSignals.add("django");
        }
        if (/@SpringBootApplication|SpringApplication\.run/i.test(content)) {
            importSignals.add("spring-boot");
        }
        if (/mongoose\.connect|MongoClient/i.test(content)) {
            importSignals.add("mongodb");
        }

        // Static env var name extraction (names only, never values)
        for (const m of content.matchAll(/(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]{1,64})\b/g)) {
            if (!IGNORED_ENV_NAMES.has(m[1])) {
                codeEnvVars.push(m[1]);
            }
        }
        for (const m of content.matchAll(/os\.(?:getenv|environ\.get)\(\s*["']([A-Z][A-Z0-9_]{1,64})["']/g)) {
            if (!IGNORED_ENV_NAMES.has(m[1])) {
                codeEnvVars.push(m[1]);
            }
        }
    }

    return {
        extCounts,
        topDirs: [...topDirs],
        allDirs: [...allDirs],
        entryPoints,
        importSignals: [...importSignals],
        codeEnvVars: sanitizeEnvironmentVariableNames(codeEnvVars)
    };
};

export const scanProjectFiles = (rawFiles, options = {}) => {
    if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
        throw new ValidationError(
            "No project files available for project scanning.",
            400,
            "EMPTY_PROJECT"
        );
    }

    const safeFiles = rawFiles
        .map((file) => ({
            ...file,
            relativePath: normalizePosixPath(file.relativePath)
        }))
        .filter((file) => file.relativePath && !isExcludedScannerPath(file.relativePath))
        .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

    if (safeFiles.length === 0) {
        throw new ValidationError(
            "No analyzable project files remain after excluding build artifacts, caches, and sensitive files.",
            400,
            "MISSING_PROJECT_FILES"
        );
    }

    const rootDirectory = detectProjectRoot(safeFiles, options.rootDirOverride || null);
    const prefix = rootDirectory !== "." ? `${rootDirectory}/` : "";

    const scopedFiles = safeFiles
        .filter((file) => !prefix || file.relativePath.toLowerCase().startsWith(prefix.toLowerCase()))
        .map((file) => ({
            ...file,
            relativePath: prefix ? file.relativePath.slice(prefix.length) : file.relativePath
        }))
        .filter((file) => Boolean(file.relativePath));

    const fileMap = buildFileMap(scopedFiles);
    const packageJsonFile = getScopedFile(fileMap, ".", "package.json");
    const packageJson = packageJsonFile
        ? parseJsonFileStrict(packageJsonFile, "INVALID_PACKAGE_JSON", "package.json")
        : null;

    const indexHtmlFile = getScopedFile(fileMap, ".", "index.html");
    const publicIndexHtmlFile = getScopedFile(fileMap, ".", "public/index.html");
    const requirementsFile = getScopedFile(fileMap, ".", "requirements.txt");
    const pyprojectFile = getScopedFile(fileMap, ".", "pyproject.toml");
    const managePyFile = getScopedFile(fileMap, ".", "manage.py");
    const pomXmlFile = getScopedFile(fileMap, ".", "pom.xml");
    const buildGradleFile = getScopedFile(fileMap, ".", "build.gradle")
        || getScopedFile(fileMap, ".", "build.gradle.kts");

    const lockfiles = [];
    for (const lockName of LOCKFILE_BASENAMES) {
        if (getScopedFile(fileMap, ".", lockName)) {
            lockfiles.push(lockName);
        }
    }

    const manifestDirs = findManifestDirectories(scopedFiles);
    const subprojectRoots = [...manifestDirs.keys()].filter((dir) => {
        if (dir === ".") return false;
        const manifests = manifestDirs.get(dir);
        if (dir.toLowerCase() === "public" && manifests.size === 1 && manifests.has("index.html")) {
            return false;
        }
        return true;
    });

    const configs = parseStaticFrameworkConfigs(fileMap, ".");
    const envExampleVars = parseEnvExampleNames(scopedFiles);
    const sourceSignals = scanSourceSignals(scopedFiles, { deep: false });
    const requiredEnvironmentVariables = sanitizeEnvironmentVariableNames([
        ...envExampleVars,
        ...sourceSignals.codeEnvVars
    ]);

    const readmeFile = getScopedFile(fileMap, ".", "README.md");
    const readmeSummary = readmeFile ? readTextSafe(readmeFile, 2000).trim() : null;

    return {
        rootDirectory,
        allFiles: safeFiles,
        scopedFiles,
        fileMap,
        projectStructure: scopedFiles.map((f) => f.relativePath),
        subprojectRoots,
        manifests: {
            packageJson,
            hasPackageJson: Boolean(packageJson),
            hasIndexHtml: Boolean(indexHtmlFile),
            hasPublicIndexHtml: Boolean(publicIndexHtmlFile),
            requirements: parseRequirementsTxt(requirementsFile),
            hasRequirementsTxt: Boolean(requirementsFile),
            pyproject: parsePyprojectToml(pyprojectFile),
            hasPyprojectToml: Boolean(pyprojectFile),
            hasManagePy: Boolean(managePyFile),
            pomXml: parsePomXml(pomXmlFile),
            hasPomXml: Boolean(pomXmlFile),
            buildGradle: parseBuildGradle(buildGradleFile),
            hasBuildGradle: Boolean(buildGradleFile)
        },
        lockfiles,
        configs,
        envExampleVars,
        requiredEnvironmentVariables,
        sourceSignals,
        readmeSummary,
        getFile: (relPath) => getScopedFile(fileMap, ".", relPath),
        readText: (relPath, maxChars) => readTextSafe(getScopedFile(fileMap, ".", relPath), maxChars)
    };
};

export const performDeepSourceInspection = (scanResult) => {
    const deepSignals = scanSourceSignals(scanResult.scopedFiles, { deep: true });
    return {
        ...scanResult,
        sourceSignals: deepSignals,
        requiredEnvironmentVariables: sanitizeEnvironmentVariableNames([
            ...scanResult.envExampleVars,
            ...deepSignals.codeEnvVars
        ])
    };
};

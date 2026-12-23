import {
    isSafeCommandString,
    sanitizeEnvironmentVariableNames,
    sanitizeRelativePath,
    validateScriptSafety
} from "../../utils/configValidator.js";
import { formatRunScriptCommand } from "./packageManagerDetector.service.js";

const DATABASE_SIGNATURES = [
    {
        type: "MongoDB",
        jsDeps: ["mongoose", "mongodb"],
        pyDeps: ["pymongo", "motor", "beanie"],
        envHints: ["MONGODB_URI", "MONGO_URI"]
    },
    {
        type: "PostgreSQL",
        jsDeps: ["pg", "postgres", "@neondatabase/serverless"],
        pyDeps: ["psycopg2", "psycopg2-binary", "asyncpg", "psycopg"],
        envHints: ["DATABASE_URL", "POSTGRES_URL"]
    },
    {
        type: "MySQL",
        jsDeps: ["mysql", "mysql2"],
        pyDeps: ["pymysql", "mysqlclient"],
        envHints: ["DATABASE_URL", "MYSQL_URL"]
    },
    {
        type: "Prisma",
        jsDeps: ["prisma", "@prisma/client"],
        pyDeps: [],
        envHints: ["DATABASE_URL"]
    },
    {
        type: "SQLite",
        jsDeps: ["sqlite3", "better-sqlite3"],
        pyDeps: ["aiosqlite"],
        envHints: []
    },
    {
        type: "Redis",
        jsDeps: ["redis", "ioredis", "@upstash/redis"],
        pyDeps: ["redis", "aioredis"],
        envHints: ["REDIS_URL"]
    },
    {
        type: "SQLAlchemy / SQL ORM",
        jsDeps: ["sequelize", "typeorm", "drizzle-orm", "knex"],
        pyDeps: ["sqlalchemy", "sqlmodel"],
        envHints: ["DATABASE_URL"]
    }
];

export const detectDatabaseRequirements = (scanResult) => {
    const pkg = scanResult.manifests.packageJson;
    const mergedJsDeps = {
        ...(pkg?.dependencies || {}),
        ...(pkg?.devDependencies || {})
    };
    const pyDepSet = new Set(
        [
            ...scanResult.manifests.requirements.map((d) => d.name),
            ...(scanResult.manifests.pyproject?.dependencies || [])
        ].map((name) => name.toLowerCase())
    );

    const detected = [];

    for (const sig of DATABASE_SIGNATURES) {
        const matchedJs = sig.jsDeps.filter((dep) => Boolean(mergedJsDeps[dep]));
        const matchedPy = sig.pyDeps.filter((dep) => pyDepSet.has(dep));
        const hasSignal =
            (sig.type === "MongoDB" && scanResult.sourceSignals.importSignals.includes("mongodb"));

        if (matchedJs.length > 0 || matchedPy.length > 0 || hasSignal) {
            detected.push({
                type: sig.type,
                drivers: [...matchedJs, ...matchedPy],
                envHints: sig.envHints
            });
        }
    }

    return detected;
};

const inferRuntimeVersion = (scanResult, frameworkMatch) => {
    const lang = (frameworkMatch.language || "").toLowerCase();
    const pkg = scanResult.manifests.packageJson;

    if (lang.includes("python")) {
        return scanResult.configs.runtimeHints.python
            || scanResult.manifests.pyproject?.pythonVersion
            || "3.11";
    }

    if (lang === "java" || lang === "kotlin") {
        return scanResult.manifests.pomXml?.javaVersion
            || scanResult.manifests.buildGradle?.javaVersion
            || "17";
    }

    if (lang.includes("html")) {
        return null;
    }

    return scanResult.configs.runtimeHints.node
        || pkg?.engines?.node
        || "20.x";
};

const inferProjectName = (scanResult) => {
    const pkgName = scanResult.manifests.packageJson?.name;
    if (typeof pkgName === "string" && pkgName.trim()) {
        return pkgName.trim();
    }
    if (scanResult.manifests.pomXml?.artifactId) {
        return scanResult.manifests.pomXml.artifactId;
    }
    if (scanResult.manifests.pyproject?.name) {
        return scanResult.manifests.pyproject.name;
    }
    if (scanResult.configs.angularProjectName) {
        return scanResult.configs.angularProjectName;
    }
    if (scanResult.rootDirectory && scanResult.rootDirectory !== ".") {
        return scanResult.rootDirectory.split("/").pop();
    }
    return "deploymind-project";
};

const resolveBuildCommand = (scanResult, frameworkMatch, packageManagerResult, warnings) => {
    const pkg = scanResult.manifests.packageJson;
    const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
    const pm = packageManagerResult.packageManager;

    if (frameworkMatch.id === "html-css-js") {
        return null;
    }

    if (frameworkMatch.id === "spring-boot") {
        return packageManagerResult.installCommand;
    }

    if (frameworkMatch.category === "backend" && !frameworkMatch.requiresBuild) {
        if (typeof scripts.build === "string" && scripts.build.trim()) {
            const safety = validateScriptSafety(scripts.build, "build");
            if (safety.valid) {
                return formatRunScriptCommand(pm, "build");
            }
            warnings.push(safety.reason);
        }
        return null;
    }

    if (pkg) {
        if (typeof scripts.build === "string" && scripts.build.trim()) {
            const safety = validateScriptSafety(scripts.build, "build");
            if (!safety.valid) {
                warnings.push(safety.reason);
                return null;
            }
            return formatRunScriptCommand(pm, "build");
        }

        if (typeof scripts["build:prod"] === "string" && scripts["build:prod"].trim()) {
            const safety = validateScriptSafety(scripts["build:prod"], "build:prod");
            if (safety.valid) {
                warnings.push("Using 'build:prod' script from package.json because 'build' script was absent.");
                return formatRunScriptCommand(pm, "build:prod");
            }
        }

        if (scanResult.configs.vercelConfig?.buildCommand && isSafeCommandString(scanResult.configs.vercelConfig.buildCommand)) {
            return scanResult.configs.vercelConfig.buildCommand.trim();
        }
        if (scanResult.configs.renderYaml?.buildCommand && isSafeCommandString(scanResult.configs.renderYaml.buildCommand)) {
            return scanResult.configs.renderYaml.buildCommand.trim();
        }

        if (frameworkMatch.requiresBuild) {
            warnings.push(`Missing 'build' script in package.json for ${frameworkMatch.framework} project.`);
        }
    }

    return null;
};

const resolveStartCommand = (scanResult, frameworkMatch, packageManagerResult, warnings) => {
    if (frameworkMatch.projectType === "static") {
        return null;
    }

    const pkg = scanResult.manifests.packageJson;
    const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
    const pm = packageManagerResult.packageManager;

    if (pkg) {
        if (typeof scripts["start:prod"] === "string" && scripts["start:prod"].trim()) {
            const safety = validateScriptSafety(scripts["start:prod"], "start:prod");
            if (safety.valid) {
                return formatRunScriptCommand(pm, "start:prod");
            }
        }
        if (typeof scripts.start === "string" && scripts.start.trim()) {
            const safety = validateScriptSafety(scripts.start, "start");
            if (safety.valid) {
                return formatRunScriptCommand(pm, "start");
            }
            warnings.push(safety.reason);
        }

        if (scanResult.configs.renderYaml?.startCommand && isSafeCommandString(scanResult.configs.renderYaml.startCommand)) {
            return scanResult.configs.renderYaml.startCommand.trim();
        }

        if (frameworkMatch.id === "nextjs") {
            return formatRunScriptCommand(pm, "start") || "npx next start";
        }
        if (frameworkMatch.id === "nuxtjs") {
            return "node .output/server/index.mjs";
        }
        if (frameworkMatch.id === "sveltekit") {
            return "node build/index.js";
        }

        const entryPoint = frameworkMatch.entryPoint;
        if (entryPoint && /\.(js|mjs|cjs)$/i.test(entryPoint)) {
            warnings.push(`No 'start' script in package.json; inferred 'node ${entryPoint}'.`);
            return `node ${entryPoint}`;
        }

        warnings.push(`Missing 'start' script in package.json for ${frameworkMatch.framework} service.`);
        return null;
    }

    if (frameworkMatch.id === "django") {
        const wsgiFile = scanResult.projectStructure.find((p) => /wsgi\.py$/i.test(p));
        if (wsgiFile) {
            const modulePath = wsgiFile.replace(/\.py$/i, "").replace(/\//g, ".");
            return `gunicorn ${modulePath}:application`;
        }
        return "python manage.py runserver 0.0.0.0:8000";
    }

    if (frameworkMatch.id === "fastapi") {
        const entry = frameworkMatch.entryPoint || "main.py";
        const modulePath = entry.replace(/\.py$/i, "").replace(/\//g, ".");
        return `uvicorn ${modulePath}:app --host 0.0.0.0 --port 8000`;
    }

    if (frameworkMatch.id === "flask") {
        const entry = frameworkMatch.entryPoint || "app.py";
        const hasGunicorn = scanResult.manifests.requirements.some((d) => d.name === "gunicorn");
        if (hasGunicorn) {
            const modulePath = entry.replace(/\.py$/i, "").replace(/\//g, ".");
            return `gunicorn ${modulePath}:app`;
        }
        return `python ${entry}`;
    }

    if (frameworkMatch.id === "spring-boot") {
        return packageManagerResult.packageManager === "gradle"
            ? "java -jar build/libs/*.jar"
            : "java -jar target/*.jar";
    }

    return null;
};

const resolveOutputDirectory = (scanResult, frameworkMatch) => {
    // Respect explicit cloud config output directories when safe
    if (scanResult.configs.wranglerConfig?.outputDir) {
        return scanResult.configs.wranglerConfig.outputDir;
    }
    if (scanResult.configs.renderYaml?.staticPublishPath) {
        return scanResult.configs.renderYaml.staticPublishPath;
    }
    if (scanResult.configs.vercelConfig?.outputDirectory) {
        return scanResult.configs.vercelConfig.outputDirectory;
    }

    switch (frameworkMatch.id) {
        case "html-css-js":
            return ".";
        case "react-vite":
        case "vue-vite":
        case "vanilla-vite":
            return scanResult.configs.viteOutDir || "dist";
        case "create-react-app":
            return "build";
        case "angular":
            return scanResult.configs.angularOutputPath || "dist";
        case "nextjs":
            return scanResult.configs.nextOutput === "export"
                ? "out"
                : (scanResult.configs.nextDistDir || ".next");
        case "nuxtjs":
            return scanResult.configs.nuxtSsr === false ? ".output/public" : ".output";
        case "sveltekit":
            return scanResult.configs.svelteAdapter === "adapter-static" ? "build" : ".svelte-kit";
        case "svelte":
            return scanResult.configs.viteOutDir || "dist";
        case "astro":
            return scanResult.configs.astroOutDir || "dist";
        case "spring-boot":
            return scanResult.manifests.hasBuildGradle ? "build/libs" : "target";
        default:
            return null;
    }
};

export const generateDeploymentConfig = ({
    scanResult,
    frameworkMatch,
    packageManagerResult,
    overrides = {}
}) => {
    const warnings = [
        ...(frameworkMatch.warnings || []),
        ...(packageManagerResult.warnings || [])
    ];

    const projectName = inferProjectName(scanResult);
    const installCommand = packageManagerResult.installCommand;
    let buildCommand = resolveBuildCommand(scanResult, frameworkMatch, packageManagerResult, warnings);
    let startCommand = resolveStartCommand(scanResult, frameworkMatch, packageManagerResult, warnings);
    let outputDir = resolveOutputDirectory(scanResult, frameworkMatch);
    let rootDirectory = scanResult.rootDirectory || ".";

    if (typeof overrides.buildCommand === "string" && overrides.buildCommand.trim()) {
        if (isSafeCommandString(overrides.buildCommand)) {
            buildCommand = overrides.buildCommand.trim();
        } else {
            warnings.push("Ignored unsafe custom buildCommand override.");
        }
    }

    if (typeof overrides.outputDir === "string" && overrides.outputDir.trim()) {
        const safeOut = sanitizeRelativePath(overrides.outputDir, { allowDot: true });
        if (safeOut) {
            outputDir = safeOut;
        } else {
            warnings.push("Ignored unsafe custom outputDir override.");
        }
    }

    if (typeof overrides.rootDir === "string" && overrides.rootDir.trim()) {
        const safeRoot = sanitizeRelativePath(overrides.rootDir, { allowDot: true });
        if (safeRoot) {
            rootDirectory = safeRoot;
        }
    }

    const databaseRequirements = detectDatabaseRequirements(scanResult);
    const dbEnvHints = databaseRequirements.flatMap((db) => db.envHints);
    const requiredEnvironmentVariables = sanitizeEnvironmentVariableNames([
        ...scanResult.requiredEnvironmentVariables,
        ...dbEnvHints
    ]);

    const pkg = scanResult.manifests.packageJson;
    const runtimeDeps = pkg?.dependencies && typeof pkg.dependencies === "object"
        ? Object.entries(pkg.dependencies).map(([name, version]) => ({ name, version: String(version) }))
        : scanResult.manifests.requirements.map((d) => ({ name: d.rawName, version: d.version }));

    const devDeps = pkg?.devDependencies && typeof pkg.devDependencies === "object"
        ? Object.entries(pkg.devDependencies).map(([name, version]) => ({ name, version: String(version) }))
        : [];

    return {
        projectName,
        programmingLanguage: frameworkMatch.language,
        framework: frameworkMatch.framework,
        frameworkVersion: frameworkMatch.frameworkVersion || null,
        projectType: frameworkMatch.projectType,
        deploymentServiceType: frameworkMatch.serviceType,
        buildTool: frameworkMatch.buildTool || "None",
        requiresBuild: Boolean(frameworkMatch.requiresBuild),
        rootDirectory,
        packageManager: packageManagerResult.packageManager,
        lockfileConflict: Boolean(packageManagerResult.conflict),
        entryPoint: frameworkMatch.entryPoint || null,
        runtimeVersion: inferRuntimeVersion(scanResult, frameworkMatch),
        configuration: {
            installCommand,
            buildCommand,
            startCommand,
            outputDir
        },
        dependencies: {
            runtime: runtimeDeps,
            development: devDeps
        },
        requiredEnvironmentVariables,
        databaseRequirements,
        warnings: [...new Set(warnings)]
    };
};

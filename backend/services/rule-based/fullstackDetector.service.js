import { scanProjectFiles } from "./projectScanner.service.js";
import { detectPackageManager } from "./packageManagerDetector.service.js";
import { evaluateFrameworkRules } from "./frameworkRules.registry.js";
import { generateDeploymentConfig } from "./configGenerator.service.js";
import { selectCloudProviders } from "./providerSelector.service.js";

const FRONTEND_DIR_NAMES = new Set(["frontend", "client", "web", "ui", "app"]);
const BACKEND_DIR_NAMES = new Set(["backend", "server", "api", "service"]);

const classifyFullstackArchetype = (services) => {
    const frameworks = new Set(services.map((s) => s.framework));
    const allDbs = new Set(services.flatMap((s) => s.databaseRequirements.map((d) => d.type)));

    const hasExpressOrNode = frameworks.has("Express.js") || frameworks.has("Node.js") || frameworks.has("Fastify") || frameworks.has("NestJS");
    const hasReact = frameworks.has("React + Vite") || frameworks.has("Create React App") || frameworks.has("Next.js");
    const hasAngular = frameworks.has("Angular");
    const hasMongo = allDbs.has("MongoDB");

    if (hasMongo && frameworks.has("Express.js") && hasReact) {
        return "MERN Stack";
    }
    if (hasMongo && frameworks.has("Express.js") && hasAngular) {
        return "MEAN Stack";
    }
    if (hasExpressOrNode && (hasReact || hasAngular || frameworks.has("Vue + Vite") || frameworks.has("HTML/CSS/JS"))) {
        return "Full-Stack Web Application";
    }
    return "Multi-Service Application";
};

const detectInterServiceLinks = (services, rootScan) => {
    const links = [];
    const frontendServices = services.filter((s) => s.category === "frontend" || s.projectType === "static" || s.projectType === "ssr");
    const backendServices = services.filter((s) => s.category === "backend" || s.projectType === "backend");

    if (frontendServices.length > 0 && backendServices.length > 0) {
        for (const fe of frontendServices) {
            const apiEnvVars = fe.requiredEnvironmentVariables.filter((v) =>
                /(API|BACKEND|SERVER)_URL|BASE_URL|ENDPOINT/i.test(v)
            );

            for (const be of backendServices) {
                links.push({
                    from: fe.serviceRoot,
                    to: be.serviceRoot,
                    type: "http_api",
                    signals: [
                        ...(fe.hasProxyConfig ? ["dev_proxy_configured"] : []),
                        ...apiEnvVars.map((v) => `env:${v}`)
                    ]
                });
            }
        }
    }

    for (const svc of services) {
        for (const db of svc.databaseRequirements) {
            links.push({
                from: svc.serviceRoot,
                to: db.type,
                type: "database",
                drivers: db.drivers,
                envHints: db.envHints
            });
        }
    }

    // Check root docker-compose.yml if present
    if (rootScan.getFile("docker-compose.yml") || rootScan.getFile("docker-compose.yaml")) {
        links.push({
            from: ".",
            to: "docker-compose",
            type: "orchestration"
        });
    }

    return links;
};

const analyzeSubproject = (rawFiles, subRoot) => {
    const subScan = scanProjectFiles(rawFiles, { rootDirOverride: subRoot });
    const pmResult = detectPackageManager(subScan);
    const matches = evaluateFrameworkRules(subScan);
    const topMatch = matches[0] || null;

    if (!topMatch) {
        return {
            serviceRoot: subRoot,
            detected: false,
            framework: "Unknown",
            category: FRONTEND_DIR_NAMES.has(subRoot.toLowerCase()) ? "frontend" : "unknown",
            projectType: "unknown",
            programmingLanguage: "Unknown",
            packageManager: pmResult.packageManager,
            configuration: null,
            requiredEnvironmentVariables: subScan.requiredEnvironmentVariables,
            databaseRequirements: [],
            matchedRules: [],
            confidenceScore: 0
        };
    }

    const configResult = generateDeploymentConfig({
        scanResult: subScan,
        frameworkMatch: topMatch,
        packageManagerResult: pmResult
    });

    const providerResult = selectCloudProviders({
        projectType: configResult.projectType,
        framework: configResult.framework
    });

    return {
        serviceRoot: subRoot,
        detected: true,
        framework: configResult.framework,
        frameworkVersion: configResult.frameworkVersion,
        category: topMatch.category,
        projectType: configResult.projectType,
        deploymentServiceType: configResult.deploymentServiceType,
        programmingLanguage: configResult.programmingLanguage,
        packageManager: configResult.packageManager,
        configuration: configResult.configuration,
        entryPoint: configResult.entryPoint,
        runtimeVersion: configResult.runtimeVersion,
        requiredEnvironmentVariables: configResult.requiredEnvironmentVariables,
        databaseRequirements: configResult.databaseRequirements,
        hasProxyConfig: Boolean(subScan.configs.viteHasProxy || subScan.manifests.packageJson?.proxy),
        supportedProviders: providerResult.supportedProviders,
        recommendedProvider: providerResult.recommendedProvider,
        matchedRules: topMatch.matchedRules,
        confidenceScore: topMatch.score,
        warnings: configResult.warnings
    };
};

export const detectFullstackProject = (scanResult) => {
    const subRoots = scanResult.subprojectRoots || [];

    // Case 1: Multiple subproject directories (frontend/backend, client/server, apps/*, etc.)
    if (subRoots.length >= 2) {
        const services = subRoots
            .map((subRoot) => analyzeSubproject(scanResult.scopedFiles, subRoot))
            .filter((svc) => svc.detected || FRONTEND_DIR_NAMES.has(svc.serviceRoot.toLowerCase()) || BACKEND_DIR_NAMES.has(svc.serviceRoot.toLowerCase()));

        if (services.length >= 2) {
            const archetype = classifyFullstackArchetype(services);
            const serviceDependencies = detectInterServiceLinks(services, scanResult);
            const allLanguages = [...new Set(services.map((s) => s.programmingLanguage).filter((l) => l && l !== "Unknown"))];
            const allEnvVars = [...new Set(services.flatMap((s) => s.requiredEnvironmentVariables))];
            const allDatabases = services.flatMap((s) => s.databaseRequirements);

            const avgConfidence = Math.round(
                services.reduce((sum, s) => sum + s.confidenceScore, 0) / services.length
            );

            return {
                isFullstack: true,
                framework: archetype,
                programmingLanguage: allLanguages.join(" / ") || "JavaScript",
                projectType: "fullstack",
                deploymentServiceType: "multi_service",
                services,
                serviceDependencies,
                requiredEnvironmentVariables: allEnvVars,
                databaseRequirements: allDatabases,
                confidenceScore: avgConfidence,
                matchedRules: [
                    "MULTI_APP_DIRECTORY_STRUCTURE",
                    ...services.flatMap((s) => s.matchedRules.map((r) => `${s.serviceRoot}:${r}`))
                ],
                multiServiceDeploymentSupported: false,
                deploymentLimitation: "Multi-service full-stack deployment is not supported as a single combined deployment yet. Frontend static services can be deployed separately (e.g., via Cloudflare Pages or Render Static Site using their rootDirectory), while backend web service deployment requires separate hosting.",
                warnings: [
                    "Full-stack multi-application repository detected. Each service has its own independent deployment configuration.",
                    "Automated single-click multi-service deployment is not currently implemented; deploy each service individually."
                ]
            };
        }
    }

    // Case 2: Root backend + sub-directory frontend (e.g., MERN where root is Express + client/ is React)
    if (scanResult.manifests.hasPackageJson && subRoots.length >= 1) {
        const rootMatches = evaluateFrameworkRules(scanResult);
        const rootMatch = rootMatches[0];
        if (rootMatch && rootMatch.category === "backend") {
            const rootService = analyzeSubproject(scanResult.scopedFiles, ".");
            const childServices = subRoots.map((subRoot) => analyzeSubproject(scanResult.scopedFiles, subRoot));
            const services = [rootService, ...childServices].filter((s) => s.detected);

            if (services.length >= 2) {
                const archetype = classifyFullstackArchetype(services);
                const serviceDependencies = detectInterServiceLinks(services, scanResult);
                const avgConfidence = Math.round(
                    services.reduce((sum, s) => sum + s.confidenceScore, 0) / services.length
                );

                return {
                    isFullstack: true,
                    framework: archetype,
                    programmingLanguage: [...new Set(services.map((s) => s.programmingLanguage))].join(" / "),
                    projectType: "fullstack",
                    deploymentServiceType: "multi_service",
                    services,
                    serviceDependencies,
                    requiredEnvironmentVariables: [...new Set(services.flatMap((s) => s.requiredEnvironmentVariables))],
                    databaseRequirements: services.flatMap((s) => s.databaseRequirements),
                    confidenceScore: avgConfidence,
                    matchedRules: [
                        "ROOT_BACKEND_AND_SUB_FRONTEND",
                        ...services.flatMap((s) => s.matchedRules)
                    ],
                    multiServiceDeploymentSupported: false,
                    deploymentLimitation: "Multi-service full-stack deployment is not supported as a single combined deployment yet.",
                    warnings: [
                        "Full-stack structure detected (root backend with nested frontend directory)."
                    ]
                };
            }
        }
    }

    // Case 3: Single package.json containing both Express + React/Angular + MongoDB
    const pkg = scanResult.manifests.packageJson;
    if (pkg) {
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        const hasBackend = Boolean(deps.express || deps.fastify || deps["@nestjs/core"]);
        const hasFrontend = Boolean(deps.react || deps.vue || deps["@angular/core"]);
        if (hasBackend && hasFrontend) {
            const hasMongo = Boolean(deps.mongoose || deps.mongodb);
            const archetype = hasMongo && deps.express && deps.react
                ? "MERN Stack"
                : hasMongo && deps.express && deps["@angular/core"]
                    ? "MEAN Stack"
                    : "Full-Stack Web Application";

            return {
                isFullstack: true,
                framework: archetype,
                programmingLanguage: "JavaScript",
                projectType: "fullstack",
                deploymentServiceType: "multi_service",
                services: [],
                serviceDependencies: [],
                requiredEnvironmentVariables: scanResult.requiredEnvironmentVariables,
                databaseRequirements: [],
                confidenceScore: 80,
                matchedRules: ["COMBINED_FRONTEND_BACKEND_DEPENDENCIES"],
                multiServiceDeploymentSupported: false,
                deploymentLimitation: "Single-manifest full-stack project detected; requires separate or custom multi-stage deployment configuration.",
                warnings: [
                    "Combined frontend and backend dependencies detected in a single package.json."
                ]
            };
        }
    }

    return { isFullstack: false };
};

import { ValidationError } from "../../utils/fileValidator.js";
import { scanProjectFiles } from "./projectScanner.service.js";
import { detectPackageManager } from "./packageManagerDetector.service.js";
import { evaluateFrameworkRules } from "./frameworkRules.registry.js";
import { generateDeploymentConfig } from "./configGenerator.service.js";

const DEFAULT_ALLOWED_FRAMEWORKS = new Set([
    "html-css-js",
    "react-vite",
    "create-react-app"
]);

const DEFAULT_UNSUPPORTED_MESSAGE =
    "Unsupported project type. Currently supported project types are: HTML/CSS/JS, React + Vite, and Create React App.";

const formatLegacyInstallAndBuildCommand = (packageManager, buildScriptCommand) => {
    if (!buildScriptCommand) {
        return "";
    }
    if (packageManager === "yarn") {
        return "yarn install && yarn build";
    }
    if (packageManager === "pnpm") {
        return "pnpm install && pnpm run build";
    }
    if (packageManager === "bun") {
        return "bun install && bun run build";
    }
    return "npm install && npm run build";
};

export const detectFramework = (files, options = {}) => {
    const {
        allowedFrameworkIds = DEFAULT_ALLOWED_FRAMEWORKS,
        unsupportedMessage = DEFAULT_UNSUPPORTED_MESSAGE,
        buildCommandMode = "installAndBuild"
    } = options;

    if (!Array.isArray(files) || files.length === 0) {
        throw new ValidationError(
            "No project files available for framework detection.",
            400,
            "EMPTY_PROJECT"
        );
    }

    const scanResult = scanProjectFiles(files);
    const pmResult = detectPackageManager(scanResult);

    if (pmResult.conflict) {
        throw new ValidationError(
            pmResult.conflictReason,
            400,
            pmResult.conflictCode || "CONFLICTING_LOCKFILES",
            { detectedLockfiles: pmResult.detectedLockfiles }
        );
    }

    const matches = evaluateFrameworkRules(scanResult);
    const topMatch = matches[0] || null;

    // Check for static HTML directory containing non-index HTML files
    if (!topMatch && !scanResult.manifests.hasPackageJson && !scanResult.manifests.hasIndexHtml) {
        const anyHtmlAtRoot = scanResult.projectStructure.some(
            (rel) => !rel.includes("/") && rel.toLowerCase().endsWith(".html")
        );
        if (anyHtmlAtRoot) {
            throw new ValidationError(
                "Static HTML project must include an index.html entry file.",
                400,
                "MISSING_BUILD_CONFIGURATION"
            );
        }
    }

    if (!topMatch || !allowedFrameworkIds.has(topMatch.id)) {
        throw new ValidationError(
            unsupportedMessage,
            400,
            "UNSUPPORTED_FRAMEWORK"
        );
    }

    const configResult = generateDeploymentConfig({
        scanResult,
        frameworkMatch: topMatch,
        packageManagerResult: pmResult
    });

    if (topMatch.requiresBuild && !configResult.configuration.buildCommand) {
        throw new ValidationError(
            `Missing 'build' script in package.json for ${topMatch.framework} project.`,
            400,
            "MISSING_BUILD_CONFIGURATION"
        );
    }

    const rawBuildCommand = configResult.configuration.buildCommand || "";
    const resolvedBuildCommand = topMatch.id === "html-css-js"
        ? ""
        : buildCommandMode === "buildOnly"
            ? rawBuildCommand
            : formatLegacyInstallAndBuildCommand(configResult.packageManager, rawBuildCommand);

    return {
        framework: configResult.framework,
        serviceType: "static_site",
        packageManager: configResult.packageManager,
        buildCommand: resolvedBuildCommand,
        publishPath: configResult.configuration.outputDir || ".",
        rootDir: configResult.rootDirectory === "." ? "" : configResult.rootDirectory,
        matchedRules: topMatch.matchedRules,
        confidenceScore: topMatch.score
    };
};

import { ValidationError } from "../utils/fileValidator.js";
import { createAnalysisLogger, redactSensitiveMessage } from "../utils/analysisLogger.js";
import { validateDeploymentConfig } from "../utils/configValidator.js";
import { prepareProjectContext } from "../utils/analysis.utils.js";
import { analyzeProjectWithFallback, getConfiguredAIProviders } from "./aiManager.service.js";
import { scanProjectFiles, performDeepSourceInspection } from "./rule-based/projectScanner.service.js";
import { detectPackageManager } from "./rule-based/packageManagerDetector.service.js";
import { evaluateFrameworkRules } from "./rule-based/frameworkRules.registry.js";
import { calculateConfidenceAssessment, getConfidenceThresholds } from "./rule-based/confidenceScorer.service.js";
import { generateDeploymentConfig } from "./rule-based/configGenerator.service.js";
import { selectCloudProviders } from "./rule-based/providerSelector.service.js";
import { detectFullstackProject } from "./rule-based/fullstackDetector.service.js";

export const isRuleBasedRoutingEnabled = (override = undefined) => {
    if (typeof override === "boolean") {
        return override;
    }

    const raw = process.env.RULE_BASED_ROUTING;
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return true;
    }

    const normalized = String(raw).trim().toLowerCase();
    return !["false", "0", "no", "off"].includes(normalized);
};

const inferPackageManagerFromContext = (projectContext) =>
    projectContext?.packageMetadata?.packageManager || null;

const buildCompatibleAnalysisObject = ({
    configResult,
    providerResult,
    projectFunctionality,
    possibleDeploymentIssues = [],
    ready = true,
    readinessStatus = "ready",
    readinessSummary = "Deployment configuration generated and validated deterministically."
}) => ({
    projectType: configResult.projectType,
    programmingLanguage: configResult.programmingLanguage,
    framework: configResult.framework,
    buildTool: configResult.buildTool || "None",
    dependencies: configResult.dependencies || { runtime: [], development: [] },
    projectFunctionality,
    installationCommand: configResult.configuration.installCommand || "None required",
    buildCommand: configResult.configuration.buildCommand || "None required",
    startCommand: configResult.configuration.startCommand ?? null,
    outputDirectory: configResult.configuration.outputDir || ".",
    suitableCloudHostingPlatforms: providerResult.supportedProviders.length > 0
        ? providerResult.supportedProviders
        : providerResult.theoreticalPlatforms,
    requiredEnvironmentVariables: configResult.requiredEnvironmentVariables || [],
    possibleDeploymentIssues,
    deploymentReadiness: {
        ready,
        status: readinessStatus,
        summary: readinessSummary
    }
});

const inferProjectTypeFromAI = (aiAnalysis) => {
    const raw = String(aiAnalysis.projectType || "").toLowerCase();
    if (raw.includes("full-stack") || raw.includes("fullstack")) return "fullstack";
    if (raw.includes("ssr") || raw.includes("server-side") || raw.includes("server side")) return "ssr";
    if (raw.includes("backend") || raw.includes("api") || raw.includes("server")) return "backend";
    if (raw.includes("static")) return "static";
    return aiAnalysis.startCommand ? "backend" : "static";
};

const checkCoreProjectFilesExist = (scanResult) => {
    const m = scanResult.manifests;
    if (
        m.hasPackageJson ||
        m.hasIndexHtml ||
        m.hasRequirementsTxt ||
        m.hasPyprojectToml ||
        m.hasManagePy ||
        m.hasPomXml ||
        m.hasBuildGradle ||
        (Array.isArray(scanResult.subprojectRoots) && scanResult.subprojectRoots.length > 0)
    ) {
        return;
    }

    const extCounts = scanResult.sourceSignals.extCounts || {};
    const hasJsFiles = Boolean(extCounts[".js"] || extCounts[".jsx"] || extCounts[".ts"] || extCounts[".tsx"]);

    if (hasJsFiles) {
        throw new ValidationError(
            "Missing package.json in uploaded JavaScript/TypeScript project (and no index.html found).",
            400,
            "MISSING_PACKAGE_JSON",
            {
                suggestions: [
                    "Include a valid package.json in the project root.",
                    "If this is a static HTML/CSS/JS site, include an index.html entry file at the root."
                ]
            }
        );
    }

    throw new ValidationError(
        "Missing core project files: expected package.json, index.html, requirements.txt, pyproject.toml, pom.xml, or build.gradle.",
        400,
        "MISSING_PROJECT_FILES"
    );
};

const summarizePartialFindings = ({
    scanResult,
    pmResult,
    matches,
    configDraft,
    assessment
}) => ({
    rootDirectory: scanResult.rootDirectory,
    packageManager: pmResult.packageManager,
    detectedLockfiles: pmResult.detectedLockfiles,
    candidateFrameworks: matches.slice(0, 3).map((m) => ({
        framework: m.framework,
        score: m.score,
        matchedRules: m.matchedRules
    })),
    confidenceScore: assessment?.confidenceScore ?? 0,
    requiredEnvironmentVariables: scanResult.requiredEnvironmentVariables,
    databaseRequirements: configDraft?.databaseRequirements || [],
    warnings: [
        ...(pmResult.warnings || []),
        ...(assessment?.adjustments || [])
    ]
});

const runValidatedAIAnalysis = async ({
    filesForAI,
    projectContext,
    partialRuleFindings = null,
    rootDirectory = ".",
    packageManager = null,
    preferredProvider = null,
    aiAnalyzer,
    logger,
    ruleBasedRouting,
    fallbackReasonCode = null,
    fallbackReasonMessage = null,
    confidenceScore = null,
    initialConfidenceScore = null,
    additionalInspectionPerformed = false,
    matchedRules = []
}) => {
    const isDirectAI = !ruleBasedRouting;

    try {
        const aiResult = await aiAnalyzer(filesForAI, {
            projectContext: partialRuleFindings
                ? { ...projectContext, partialRuleFindings }
                : projectContext,
            partialRuleFindings
        });

        const aiAnalysis = aiResult.analysis;
        const normalizedProjectType = inferProjectTypeFromAI(aiAnalysis);

        const aiConfigForValidation = {
            framework: aiAnalysis.framework,
            programmingLanguage: aiAnalysis.programmingLanguage,
            projectType: normalizedProjectType,
            rootDirectory,
            packageManager,
            requiresBuild: Boolean(aiAnalysis.buildCommand && !/^none/i.test(aiAnalysis.buildCommand)),
            configuration: {
                installCommand: aiAnalysis.installationCommand,
                buildCommand: aiAnalysis.buildCommand,
                startCommand: aiAnalysis.startCommand ?? null,
                outputDir: aiAnalysis.outputDirectory
            }
        };

        const aiValidation = validateDeploymentConfig(aiConfigForValidation);
        if (!aiValidation.valid) {
            throw new ValidationError(
                `AI-generated configuration failed deterministic validation: ${aiValidation.errors.join("; ")}`,
                502,
                "AI_CONFIG_VALIDATION_FAILED",
                { errors: aiValidation.errors }
            );
        }

        const providerResult = selectCloudProviders({
            projectType: normalizedProjectType,
            framework: aiAnalysis.framework,
            preferredProvider
        });

        if (aiResult.fallbackTriggered) {
            logger.warn(
                `Primary AI provider failed (${aiResult.fallbackReason?.code || "error"}); ${aiResult.provider} fallback succeeded`
            );
        } else {
            logger.success(`Configuration generated via ${aiResult.provider} and validated`);
        }

        const fallbackTriggered = isDirectAI
            ? Boolean(aiResult.fallbackTriggered)
            : true;

        const fallbackReason = isDirectAI
            ? (aiResult.fallbackReason || null)
            : {
                code: fallbackReasonCode,
                message: fallbackReasonMessage,
                aiProviderFallbackTriggered: Boolean(aiResult.fallbackTriggered),
                aiProviderFallbackReason: aiResult.fallbackReason || null
            };

        return {
            success: true,
            statusCode: 200,
            ruleBasedRouting,
            analysisMethod: isDirectAI ? "ai-direct" : "ai-fallback",
            aiUsed: true,
            fallbackTriggered,
            fallbackReason,
            provider: aiResult.provider,
            aiProvider: aiResult.provider,
            aiModel: aiResult.model,
            model: aiResult.model,
            modelVersion: aiResult.modelVersion || null,
            confidenceScore,
            initialConfidenceScore,
            additionalInspectionPerformed,
            matchedRules,
            partialRuleFindings,
            configurationValidation: aiValidation,
            framework: aiAnalysis.framework,
            frameworkVersion: null,
            language: aiAnalysis.programmingLanguage,
            projectType: normalizedProjectType,
            packageManager,
            rootDirectory,
            configuration: {
                installCommand: aiAnalysis.installationCommand,
                buildCommand: aiAnalysis.buildCommand,
                startCommand: aiAnalysis.startCommand ?? null,
                outputDir: aiAnalysis.outputDirectory
            },
            requiredEnvironmentVariables: aiAnalysis.requiredEnvironmentVariables,
            recommendedProvider: providerResult.recommendedProvider,
            supportedProviders: providerResult.supportedProviders,
            providerCompatibility: providerResult.providerCompatibility,
            warnings: [
                ...(aiAnalysis.possibleDeploymentIssues || []),
                ...providerResult.warnings
            ],
            deploymentStatus: "not_deployed",
            projectStructure: aiResult.projectStructure || projectContext.projectStructure,
            inspectedFiles: aiResult.inspectedFiles || projectContext.inspectedFiles.map((f) => f.path),
            excludedRulesApplied: aiResult.excludedRulesApplied || projectContext.excludedRulesApplied,
            analysis: aiAnalysis,
            usage: aiResult.usage || null,
            tokenUsageByProvider: aiResult.tokenUsageByProvider || null,
            analysisLogs: logger.getLogs()
        };
    } catch (aiError) {
        if (aiError instanceof ValidationError && aiError.code === "UNSUPPORTED_PROVIDER") {
            throw aiError;
        }

        const sanitizedMessage = redactSensitiveMessage(aiError?.message || "AI analysis unavailable.");
        logger.error(`AI analysis failed: ${sanitizedMessage}`);
        logger.warn("Returning manual configuration request");

        return {
            success: false,
            statusCode: 503,
            code: "MANUAL_CONFIGURATION_REQUIRED",
            message: isDirectAI
                ? "Configured AI providers failed to analyze the project. Please provide manual deployment configuration."
                : "Rule-based engine could not confidently determine deployment configuration and AI fallback providers were unavailable. Please provide manual deployment configuration.",
            ruleBasedRouting,
            analysisMethod: "manual",
            aiUsed: false,
            aiAttempted: true,
            fallbackTriggered: true,
            fallbackReason: isDirectAI
                ? {
                    code: aiError?.code || "AI_PROVIDERS_UNAVAILABLE",
                    message: sanitizedMessage
                }
                : {
                    code: fallbackReasonCode,
                    message: fallbackReasonMessage
                },
            requiresManualConfiguration: true,
            partialRuleFindings,
            aiError: {
                code: aiError?.code || "AI_ANALYSIS_FAILED",
                message: sanitizedMessage,
                details: aiError?.details || null
            },
            manualConfigurationRequiredFields: [
                "framework",
                "projectType",
                "installCommand",
                "buildCommand",
                "startCommand",
                "outputDir"
            ],
            supportedProviders: [],
            recommendedProvider: null,
            deploymentStatus: "not_deployed",
            projectStructure: projectContext.projectStructure,
            inspectedFiles: projectContext.inspectedFiles.map((f) => f.path),
            excludedRulesApplied: projectContext.excludedRulesApplied,
            analysisLogs: logger.getLogs()
        };
    }
};

export const analyzeProjectRuleFirst = async (extractedFiles, options = {}) => {
    const logger = createAnalysisLogger({ silent: Boolean(options.silentLogs) });
    const thresholds = getConfidenceThresholds(options.confidenceThresholds);
    const aiAnalyzer = options.aiAnalyzer || analyzeProjectWithFallback;
    const preferredProvider = options.preferredProvider || null;
    const ruleBasedRouting = isRuleBasedRoutingEnabled(options.ruleBasedRouting);
    const configuredProviders = getConfiguredAIProviders();

    if (!ruleBasedRouting) {
        logger.info(
            `RULE_BASED_ROUTING=false; skipping rule-based detection (AI route: ${configuredProviders.primary}${configuredProviders.fallback ? ` -> ${configuredProviders.fallback}` : ""})`
        );

        // Retain security filtering, manifest presence & JSON validation
        const projectContext = prepareProjectContext(extractedFiles);

        return runValidatedAIAnalysis({
            filesForAI: extractedFiles,
            projectContext,
            partialRuleFindings: null,
            rootDirectory: options.overrides?.rootDir || ".",
            packageManager: inferPackageManagerFromContext(projectContext),
            preferredProvider,
            aiAnalyzer,
            logger,
            ruleBasedRouting: false
        });
    }

    logger.info("Rule-based analysis started");

    // Step 1: Deterministic Project Scanner (throws ValidationError on empty/invalid JSON)
    const scanResult = scanProjectFiles(extractedFiles, {
        rootDirOverride: options.overrides?.rootDir || null
    });

    checkCoreProjectFilesExist(scanResult);

    // Step 2: Package Manager & Conflict Detection
    const pmResult = detectPackageManager(scanResult);
    if (pmResult.conflict) {
        logger.warn(pmResult.conflictReason);
        throw new ValidationError(
            pmResult.conflictReason,
            400,
            pmResult.conflictCode || "CONFLICTING_LOCKFILES",
            {
                detectedLockfiles: pmResult.detectedLockfiles,
                rootDirectory: scanResult.rootDirectory,
                suggestions: [
                    "Keep only one package manager lockfile in your project root.",
                    "Ensure package.json 'packageManager' field matches the lockfile."
                ]
            }
        );
    }

    const baseProjectContext = prepareProjectContext(scanResult.scopedFiles);

    // Step 3: Full-Stack Multi-Service Detection
    const fullstackResult = detectFullstackProject(scanResult);
    if (fullstackResult.isFullstack) {
        logger.info(`Full-stack architecture detected: ${fullstackResult.framework}`);
        const providerResult = selectCloudProviders({
            projectType: "fullstack",
            framework: fullstackResult.framework,
            preferredProvider
        });

        const hasServices = fullstackResult.services.length > 0;
        const primaryService = fullstackResult.services[0] || null;
        const defaultConfig = primaryService?.configuration || {
            installCommand: pmResult.installCommand,
            buildCommand: null,
            startCommand: null,
            outputDir: null
        };

        logger.info(`Rule confidence: ${fullstackResult.confidenceScore}%`);
        logger.success("Rule-based full-stack analysis completed");
        logger.info("AI fallback skipped");

        const warnings = [...fullstackResult.warnings, ...providerResult.warnings];
        const configResultForSchema = {
            projectType: "fullstack",
            programmingLanguage: fullstackResult.programmingLanguage,
            framework: fullstackResult.framework,
            buildTool: hasServices ? fullstackResult.services.map((s) => s.framework).join(" + ") : "Multi-Service",
            dependencies: { runtime: [], development: [] },
            configuration: defaultConfig,
            requiredEnvironmentVariables: fullstackResult.requiredEnvironmentVariables
        };

        return {
            success: true,
            statusCode: 200,
            ruleBasedRouting: true,
            analysisMethod: "rule-based",
            aiUsed: false,
            fallbackTriggered: false,
            fallbackReason: null,
            provider: null,
            aiProvider: null,
            aiModel: null,
            model: null,
            modelVersion: null,
            confidenceScore: fullstackResult.confidenceScore,
            matchedRules: fullstackResult.matchedRules,
            framework: fullstackResult.framework,
            frameworkVersion: null,
            language: fullstackResult.programmingLanguage,
            projectType: "fullstack",
            packageManager: pmResult.packageManager,
            rootDirectory: scanResult.rootDirectory,
            configuration: defaultConfig,
            isFullstack: true,
            services: fullstackResult.services,
            serviceDependencies: fullstackResult.serviceDependencies,
            databaseRequirements: fullstackResult.databaseRequirements,
            requiredEnvironmentVariables: fullstackResult.requiredEnvironmentVariables,
            multiServiceDeploymentSupported: fullstackResult.multiServiceDeploymentSupported,
            deploymentLimitation: fullstackResult.deploymentLimitation,
            recommendedProvider: providerResult.recommendedProvider,
            supportedProviders: providerResult.supportedProviders,
            providerCompatibility: providerResult.providerCompatibility,
            warnings,
            deploymentStatus: "not_deployed",
            projectStructure: baseProjectContext.projectStructure,
            inspectedFiles: baseProjectContext.inspectedFiles.map((f) => f.path),
            excludedRulesApplied: baseProjectContext.excludedRulesApplied,
            analysis: buildCompatibleAnalysisObject({
                configResult: configResultForSchema,
                providerResult,
                projectFunctionality: `${fullstackResult.framework} full-stack application with ${fullstackResult.services.length} detected service(s).`,
                possibleDeploymentIssues: warnings,
                ready: false,
                readinessStatus: "needs_attention",
                readinessSummary: fullstackResult.deploymentLimitation
            }),
            usage: null,
            analysisLogs: logger.getLogs()
        };
    }

    // Step 4: Single-App Framework Evaluation & Config Generation
    let activeScan = scanResult;
    let matches = evaluateFrameworkRules(activeScan);
    let configDraft = matches[0]
        ? generateDeploymentConfig({
            scanResult: activeScan,
            frameworkMatch: matches[0],
            packageManagerResult: pmResult,
            overrides: options.overrides
        })
        : null;

    // Predictable error: known framework requiring a build script has none
    if (
        matches[0] &&
        matches[0].score >= thresholds.mediumThreshold &&
        matches[0].requiresBuild &&
        configDraft &&
        !configDraft.configuration.buildCommand
    ) {
        logger.error(`Missing build script for ${matches[0].framework}`);
        throw new ValidationError(
            `Missing 'build' script in package.json for ${matches[0].framework} project.`,
            400,
            "MISSING_BUILD_CONFIGURATION",
            {
                framework: matches[0].framework,
                suggestions: [
                    `Add a valid "build" script in package.json for ${matches[0].framework}.`
                ]
            }
        );
    }

    let validationResult = configDraft ? validateDeploymentConfig(configDraft) : { valid: false, errors: ["Unknown framework."], warnings: [] };
    let assessment = calculateConfidenceAssessment({
        matches,
        packageManagerResult: pmResult,
        validationResult,
        thresholds
    });

    let additionalInspectionPerformed = false;
    const initialConfidenceScore = assessment.confidenceScore;

    // Step 5: 75–89% Additional Rule-Based Inspection
    if (assessment.action === "inspect_further") {
        additionalInspectionPerformed = true;
        logger.warn(`Framework detection confidence moderate (${assessment.confidenceScore}%), running additional inspection`);
        logger.info("Additional rule inspection started");

        activeScan = performDeepSourceInspection(scanResult);
        matches = evaluateFrameworkRules(activeScan);
        configDraft = matches[0]
            ? generateDeploymentConfig({
                scanResult: activeScan,
                frameworkMatch: matches[0],
                packageManagerResult: pmResult,
                overrides: options.overrides
            })
            : null;
        validationResult = configDraft
            ? validateDeploymentConfig(configDraft)
            : { valid: false, errors: ["Unknown framework."], warnings: [] };

        assessment = calculateConfidenceAssessment({
            matches,
            packageManagerResult: pmResult,
            validationResult,
            thresholds
        });
    }

    // Step 6: Rule-Based Short-Circuit (Zero AI Calls!)
    if (assessment.action === "use_rule_based" && configDraft && validationResult.valid) {
        const providerResult = selectCloudProviders({
            projectType: configDraft.projectType,
            framework: configDraft.framework,
            preferredProvider
        });

        for (const ruleId of assessment.selectedMatch.matchedRules) {
            logger.info(`Rule matched: ${ruleId}`);
        }
        logger.info(`Rule confidence: ${assessment.confidenceScore}%`);
        logger.success("Rule-based analysis completed");
        logger.info("AI fallback skipped");

        const warnings = [...configDraft.warnings, ...providerResult.warnings];
        const summary = activeScan.readmeSummary
            ? activeScan.readmeSummary.split(/\r?\n/)[0].slice(0, 200)
            : `${configDraft.framework} (${configDraft.programmingLanguage}) ${configDraft.projectType} application.`;

        const analysisObj = buildCompatibleAnalysisObject({
            configResult: configDraft,
            providerResult,
            projectFunctionality: summary,
            possibleDeploymentIssues: warnings,
            ready: providerResult.supportedProviders.length > 0,
            readinessStatus: providerResult.supportedProviders.length > 0 ? "ready" : "needs_attention",
            readinessSummary: providerResult.supportedProviders.length > 0
                ? `${configDraft.framework} project configuration validated for ${providerResult.supportedProviders.join(", ")}.`
                : `${configDraft.framework} detected, but no currently implemented cloud adapter supports '${configDraft.projectType}' deployment.`
        });

        return {
            success: true,
            statusCode: 200,
            ruleBasedRouting: true,
            analysisMethod: "rule-based",
            aiUsed: false,
            fallbackTriggered: false,
            fallbackReason: null,
            provider: null,
            aiProvider: null,
            aiModel: null,
            model: null,
            modelVersion: null,
            confidenceScore: assessment.confidenceScore,
            initialConfidenceScore,
            additionalInspectionPerformed,
            matchedRules: assessment.selectedMatch.matchedRules,
            framework: configDraft.framework,
            frameworkVersion: configDraft.frameworkVersion,
            language: configDraft.programmingLanguage,
            projectType: configDraft.projectType,
            deploymentServiceType: configDraft.deploymentServiceType,
            packageManager: configDraft.packageManager,
            rootDirectory: configDraft.rootDirectory,
            entryPoint: configDraft.entryPoint,
            runtimeVersion: configDraft.runtimeVersion,
            requiredEnvironmentVariables: configDraft.requiredEnvironmentVariables,
            databaseRequirements: configDraft.databaseRequirements,
            configuration: configDraft.configuration,
            configurationValidation: validationResult,
            recommendedProvider: providerResult.recommendedProvider,
            supportedProviders: providerResult.supportedProviders,
            providerCompatibility: providerResult.providerCompatibility,
            warnings,
            deploymentStatus: "not_deployed",
            projectStructure: baseProjectContext.projectStructure,
            inspectedFiles: baseProjectContext.inspectedFiles.map((f) => f.path),
            excludedRulesApplied: baseProjectContext.excludedRulesApplied,
            analysis: analysisObj,
            usage: null,
            analysisLogs: logger.getLogs()
        };
    }

    // Step 7: Intelligent AI Fallback (dynamic primary -> fallback from .env)
    if (options.disableAiFallback === true) {
        throw new ValidationError(
            "Rule-based analysis could not confidently detect the project framework (AI fallback disabled).",
            422,
            "RULE_BASED_LOW_CONFIDENCE"
        );
    }
    const fallbackReasonCode = assessment.reason || "LOW_CONFIDENCE";
    const fallbackReasonMessage = matches.length === 0
        ? "No deterministic framework rule matched the uploaded project."
        : assessment.hasConflict
            ? `Conflicting framework signals detected: ${assessment.adjustments.join("; ")}`
            : `Rule-based confidence (${assessment.confidenceScore}%) below threshold (${thresholds.highThreshold}%).`;

    logger.warn(fallbackReasonMessage);
    logger.info(
        `AI fallback triggered (primary: ${configuredProviders.primary}, secondary: ${configuredProviders.fallback || "none"})`
    );

    const partialRuleFindings = summarizePartialFindings({
        scanResult: activeScan,
        pmResult,
        matches,
        configDraft,
        assessment
    });

    return runValidatedAIAnalysis({
        filesForAI: activeScan.scopedFiles,
        projectContext: baseProjectContext,
        partialRuleFindings,
        rootDirectory: activeScan.rootDirectory,
        packageManager: pmResult.packageManager,
        preferredProvider,
        aiAnalyzer,
        logger,
        ruleBasedRouting: true,
        fallbackReasonCode,
        fallbackReasonMessage,
        confidenceScore: assessment.confidenceScore,
        initialConfidenceScore,
        additionalInspectionPerformed,
        matchedRules: matches[0]?.matchedRules || []
    });
};

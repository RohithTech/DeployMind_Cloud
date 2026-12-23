import { ValidationError } from "../utils/fileValidator.js";
import {
    normalizeUsageMetadata,
    prepareProjectContext,
    sanitizeSensitiveText,
    validateAnalysisResult as validateNormalizedAnalysisResult
} from "../utils/analysis.utils.js";
import {
    analyzeProjectWithGemini,
    getGeminiConfig
} from "./gemini.service.js";
import {
    analyzeProjectWithGroq,
    getGroqConfig
} from "./groq.service.js";

const DEFAULT_PRIMARY_PROVIDER = "gemini";
const DEFAULT_FALLBACK_PROVIDER = "groq";

const PROVIDER_REGISTRY = {
    gemini: {
        label: "Gemini",
        getConfig: getGeminiConfig,
        analyze: analyzeProjectWithGemini
    },
    groq: {
        label: "Groq",
        getConfig: getGroqConfig,
        analyze: analyzeProjectWithGroq
    }
};

const ELIGIBLE_FALLBACK_CODES = new Set([
    "MISSING_GEMINI_API_KEY",
    "INVALID_GEMINI_API_KEY",
    "GEMINI_ACCESS_DENIED",
    "INVALID_GEMINI_MODEL",
    "GEMINI_QUOTA_EXCEEDED",
    "GEMINI_RATE_LIMIT_EXCEEDED",
    "GEMINI_SERVICE_UNAVAILABLE",
    "GEMINI_NETWORK_ERROR",
    "GEMINI_TIMEOUT",
    "GEMINI_RESPONSE_PARSE_ERROR",
    "GEMINI_INVALID_RESPONSE",
    "GEMINI_API_ERROR",
    "MISSING_GROQ_API_KEY",
    "INVALID_GROQ_API_KEY",
    "GROQ_ACCESS_DENIED",
    "INVALID_GROQ_MODEL",
    "GROQ_QUOTA_EXCEEDED",
    "GROQ_RATE_LIMIT_EXCEEDED",
    "GROQ_SERVICE_UNAVAILABLE",
    "GROQ_NETWORK_ERROR",
    "GROQ_TIMEOUT",
    "GROQ_RESPONSE_PARSE_ERROR",
    "GROQ_INVALID_RESPONSE",
    "GROQ_API_ERROR"
]);

export class AIServiceError extends Error {
    constructor(message, status = 503, code = "ALL_AI_PROVIDERS_FAILED", details = undefined) {
        super(message);
        this.name = "AIServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

const getActiveSecrets = () => [
    process.env.GEMINI_API_KEY || "",
    process.env.GROQ_API_KEY || ""
];

const sanitizeProviderFailure = (provider, error) => ({
    provider,
    code: error?.code || `${provider.toUpperCase()}_ERROR`,
    status: typeof error?.status === "number" ? error.status : 502,
    message: sanitizeSensitiveText(
        typeof error?.message === "string" ? error.message : `${provider} provider failed.`,
        getActiveSecrets()
    )
});

export const getConfiguredAIProviders = (overrides = {}) => {
    const rawPrimary = overrides.primaryProvider ?? process.env.AI_PRIMARY_PROVIDER;
    const primary = typeof rawPrimary === "string" && rawPrimary.trim()
        ? rawPrimary.trim().toLowerCase()
        : DEFAULT_PRIMARY_PROVIDER;

    if (!PROVIDER_REGISTRY[primary]) {
        throw new AIServiceError(
            `Unsupported AI_PRIMARY_PROVIDER "${primary}". Supported providers: gemini, groq.`,
            500,
            "INVALID_AI_PROVIDER_CONFIG"
        );
    }

    const rawFallback = overrides.fallbackProvider ?? process.env.AI_FALLBACK_PROVIDER;
    let fallback;

    if (rawFallback === undefined) {
        fallback = primary === DEFAULT_PRIMARY_PROVIDER
            ? DEFAULT_FALLBACK_PROVIDER
            : DEFAULT_PRIMARY_PROVIDER;
    } else {
        const normalizedFallback = typeof rawFallback === "string"
            ? rawFallback.trim().toLowerCase()
            : "";

        if (!normalizedFallback || normalizedFallback === "none" || normalizedFallback === "disabled") {
            fallback = null;
        } else if (!PROVIDER_REGISTRY[normalizedFallback]) {
            throw new AIServiceError(
                `Unsupported AI_FALLBACK_PROVIDER "${normalizedFallback}". Supported providers: gemini, groq, none.`,
                500,
                "INVALID_AI_PROVIDER_CONFIG"
            );
        } else if (normalizedFallback === primary) {
            fallback = null;
        } else {
            fallback = normalizedFallback;
        }
    }

    return { primary, fallback };
};

export const isEligibleFallbackError = (error) => {
    if (!error || error instanceof ValidationError) {
        return false;
    }

    if (error.name === "ValidationError" || error.code === "INVALID_AI_PROVIDER_CONFIG") {
        return false;
    }

    if (typeof error.code === "string" && ELIGIBLE_FALLBACK_CODES.has(error.code)) {
        return true;
    }

    // Any non-validation failure from the primary AI provider is eligible for fallback
    return true;
};

export const getProviderAvailability = () => {
    const checkProvider = (name) => {
        if (!name || !PROVIDER_REGISTRY[name]) {
            return null;
        }

        try {
            const config = PROVIDER_REGISTRY[name].getConfig();
            return {
                provider: name,
                available: true,
                configured: true,
                model: config.model
            };
        } catch (err) {
            return {
                provider: name,
                available: false,
                configured: false,
                reason: sanitizeSensitiveText(err.message, getActiveSecrets()),
                code: err.code || "PROVIDER_MISCONFIGURED"
            };
        }
    };

    const { primary, fallback } = getConfiguredAIProviders();

    return {
        primary: checkProvider(primary),
        secondary: checkProvider(fallback)
    };
};

const validateProviderPayload = (providerName, rawResult, projectContext) => {
    if (!rawResult || typeof rawResult !== "object") {
        const err = new Error(`${providerName} returned an invalid result payload.`);
        err.status = 502;
        err.code = `${providerName.toUpperCase()}_INVALID_RESPONSE`;
        throw err;
    }

    const validatedAnalysis = validateNormalizedAnalysisResult(
        rawResult.analysis,
        (message, details) => {
            const err = new Error(message);
            err.status = 502;
            err.code = `${providerName.toUpperCase()}_INVALID_RESPONSE`;
            err.details = details;
            return err;
        }
    );

    return {
        model: rawResult.model || null,
        modelVersion: rawResult.modelVersion || null,
        inspectedFiles: Array.isArray(rawResult.inspectedFiles)
            ? rawResult.inspectedFiles
            : projectContext.inspectedFiles.map((f) => f.path),
        projectStructure: Array.isArray(rawResult.projectStructure)
            ? rawResult.projectStructure
            : projectContext.projectStructure,
        excludedRulesApplied: Array.isArray(rawResult.excludedRulesApplied)
            ? rawResult.excludedRulesApplied
            : projectContext.excludedRulesApplied,
        analysis: validatedAnalysis,
        usage: normalizeUsageMetadata(rawResult.usage)
    };
};

export const createAIManager = (overrides = {}) => {
    const executors = {
        gemini: overrides.geminiAnalyzer || PROVIDER_REGISTRY.gemini.analyze,
        groq: overrides.groqAnalyzer || PROVIDER_REGISTRY.groq.analyze
    };

    const analyzeProject = async (extractedFiles, options = {}) => {
        // Prepare and validate project context once before calling any AI provider.
        // Application-level ValidationErrors are thrown here and never trigger fallback.
        const projectContext = options.projectContext || prepareProjectContext(extractedFiles, {
            partialRuleFindings: options.partialRuleFindings || null
        });
        const { primary: primaryProvider, fallback: fallbackProvider } = getConfiguredAIProviders(overrides);
        const tokenUsageByProvider = {};

        try {
            const rawPrimary = await executors[primaryProvider](extractedFiles, {
                projectContext,
                partialRuleFindings: options.partialRuleFindings || null
            });
            const normalizedPrimary = validateProviderPayload(
                primaryProvider,
                rawPrimary,
                projectContext
            );

            tokenUsageByProvider[primaryProvider] = normalizedPrimary.usage;

            return {
                provider: primaryProvider,
                fallbackTriggered: false,
                ...normalizedPrimary,
                tokenUsageByProvider
            };
        } catch (primaryError) {
            if (!isEligibleFallbackError(primaryError)) {
                throw primaryError;
            }

            if (!fallbackProvider) {
                throw primaryError;
            }

            const recordedPrimaryError = sanitizeProviderFailure(primaryProvider, primaryError);
            const fallbackLabel = PROVIDER_REGISTRY[fallbackProvider].label;
            console.log(`[AI] Switching to ${fallbackLabel}`);

            try {
                const rawSecondary = await executors[fallbackProvider](extractedFiles, {
                    projectContext,
                    partialRuleFindings: options.partialRuleFindings || null
                });
                const normalizedSecondary = validateProviderPayload(
                    fallbackProvider,
                    rawSecondary,
                    projectContext
                );

                tokenUsageByProvider[fallbackProvider] = normalizedSecondary.usage;

                return {
                    provider: fallbackProvider,
                    fallbackTriggered: true,
                    fallbackReason: recordedPrimaryError,
                    ...normalizedSecondary,
                    tokenUsageByProvider
                };
            } catch (secondaryError) {
                if (secondaryError instanceof ValidationError) {
                    throw secondaryError;
                }

                const recordedSecondaryError = sanitizeProviderFailure(fallbackProvider, secondaryError);
                console.error(
                    `[AI] All providers failed (primary=${recordedPrimaryError.code}, fallback=${recordedSecondaryError.code})`
                );

                throw new AIServiceError(
                    `Both primary (${PROVIDER_REGISTRY[primaryProvider].label}) and backup (${fallbackLabel}) AI providers failed to analyze the project.`,
                    503,
                    "ALL_AI_PROVIDERS_FAILED",
                    {
                        primaryProvider: recordedPrimaryError,
                        fallbackProvider: recordedSecondaryError
                    }
                );
            }
        }
    };

    return {
        analyzeProject,
        getProviderAvailability
    };
};

const defaultAIManager = createAIManager();

export const analyzeProjectWithFallback = (extractedFiles, options = {}) =>
    defaultAIManager.analyzeProject(extractedFiles, options);

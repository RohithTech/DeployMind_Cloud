import { GoogleGenAI, Type } from "@google/genai";

import { ValidationError } from "../utils/fileValidator.js";
import {
    ANALYSIS_SYSTEM_INSTRUCTION,
    buildAnalysisPrompt,
    executeWithBoundedRetries,
    isNetworkFailure,
    isTimeoutError,
    normalizeUsageMetadata,
    parseBoundedPositiveInt,
    parseJsonResponseText,
    prepareProjectContext,
    sanitizeSensitiveText,
    validateAnalysisResult as validateNormalizedAnalysisResult
} from "../utils/analysis.utils.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_TIMEOUT_MS = 25000;
const DEFAULT_GEMINI_MAX_RETRIES = 2;
const DEFAULT_GEMINI_RETRY_DELAY_MS = 1000;

const ANALYSIS_RESPONSE_SCHEMA = {
    type: Type.OBJECT,
    properties: {
        projectType: {
            type: Type.STRING,
            description: "High-level project classification, e.g. 'Static Frontend SPA' or 'Full-Stack Web App'."
        },
        programmingLanguage: {
            type: Type.STRING,
            description: "Primary programming language(s) used in the project."
        },
        framework: {
            type: Type.STRING,
            description: "Primary UI or application framework, e.g. 'React'."
        },
        buildTool: {
            type: Type.STRING,
            description: "Build tool or bundler used, e.g. 'Vite'."
        },
        dependencies: {
            type: Type.OBJECT,
            properties: {
                runtime: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            name: { type: Type.STRING },
                            version: { type: Type.STRING }
                        },
                        required: ["name", "version"]
                    }
                },
                development: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            name: { type: Type.STRING },
                            version: { type: Type.STRING }
                        },
                        required: ["name", "version"]
                    }
                }
            },
            required: ["runtime", "development"]
        },
        projectFunctionality: {
            type: Type.STRING,
            description: "Concise summary of what the application does based on inspected source files."
        },
        installationCommand: {
            type: Type.STRING,
            description: "Command to install project dependencies."
        },
        buildCommand: {
            type: Type.STRING,
            description: "Command to build the project for production."
        },
        startCommand: {
            type: Type.STRING,
            nullable: true,
            description: "Runtime start command if required in production, or null for pure static sites."
        },
        outputDirectory: {
            type: Type.STRING,
            description: "Directory containing built production assets, e.g. 'dist'."
        },
        suitableCloudHostingPlatforms: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "List of suitable cloud hosting platforms for deploying this project."
        },
        requiredEnvironmentVariables: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Environment variable names required at build or runtime, or an empty array if none."
        },
        possibleDeploymentIssues: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Potential issues or caveats to watch out for when deploying this project."
        },
        deploymentReadiness: {
            type: Type.OBJECT,
            properties: {
                ready: {
                    type: Type.BOOLEAN,
                    description: "Whether the project is ready for deployment as-is."
                },
                status: {
                    type: Type.STRING,
                    enum: ["ready", "needs_attention", "not_ready"],
                    description: "Overall deployment readiness status."
                },
                summary: {
                    type: Type.STRING,
                    description: "Brief explanation supporting the readiness status."
                }
            },
            required: ["ready", "status", "summary"]
        }
    },
    required: [
        "projectType",
        "programmingLanguage",
        "framework",
        "buildTool",
        "dependencies",
        "projectFunctionality",
        "installationCommand",
        "buildCommand",
        "startCommand",
        "outputDirectory",
        "suitableCloudHostingPlatforms",
        "requiredEnvironmentVariables",
        "possibleDeploymentIssues",
        "deploymentReadiness"
    ]
};

export class GeminiServiceError extends Error {
    constructor(message, status = 500, code = "GEMINI_ERROR", details = undefined) {
        super(message);
        this.name = "GeminiServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

export const getGeminiConfig = () => {
    const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : "";
    const configuredModel = process.env.GEMINI_MODEL ? process.env.GEMINI_MODEL.trim() : "";
    const model = (configuredModel || DEFAULT_GEMINI_MODEL).replace(/^models\//, "");

    if (!apiKey) {
        throw new GeminiServiceError(
            "Missing Gemini API key (GEMINI_API_KEY) in environment configuration.",
            500,
            "MISSING_GEMINI_API_KEY"
        );
    }

    const maxRetries = parseBoundedPositiveInt(
        process.env.GEMINI_MAX_RETRIES,
        DEFAULT_GEMINI_MAX_RETRIES,
        3
    );
    const retryDelayMs = parseBoundedPositiveInt(
        process.env.GEMINI_RETRY_DELAY,
        DEFAULT_GEMINI_RETRY_DELAY_MS,
        3000
    );
    const timeoutMs = parseBoundedPositiveInt(
        process.env.GEMINI_REQUEST_TIMEOUT_MS || process.env.AI_REQUEST_TIMEOUT_MS,
        DEFAULT_GEMINI_TIMEOUT_MS,
        60000
    );

    return { apiKey, model, maxRetries, retryDelayMs, timeoutMs };
};

const createGeminiClient = (apiKey) => new GoogleGenAI({ apiKey });

const extractUpstreamErrorDetails = (error, apiKey) => {
    const status = typeof error?.status === "number"
        ? error.status
        : typeof error?.statusCode === "number"
            ? error.statusCode
            : null;

    let rawMessage = typeof error?.message === "string" ? error.message : "Gemini API request failed.";
    let apiStatus = null;
    let reason = null;

    const jsonStart = rawMessage.indexOf("{");
    if (jsonStart !== -1) {
        try {
            const parsed = JSON.parse(rawMessage.slice(jsonStart));
            const inner = parsed?.error || parsed;
            if (typeof inner?.message === "string" && inner.message.trim()) {
                rawMessage = inner.message.trim();
            }
            if (typeof inner?.status === "string") {
                apiStatus = inner.status;
            }
            if (Array.isArray(inner?.details)) {
                const detailWithReason = inner.details.find((item) => typeof item?.reason === "string");
                if (detailWithReason) {
                    reason = detailWithReason.reason;
                }
            }
        } catch {
            // Keep original message when payload is not JSON
        }
    }

    return {
        status,
        apiStatus,
        reason,
        message: sanitizeSensitiveText(rawMessage, [apiKey]),
        causeCode: error?.cause?.code || error?.code || null
    };
};

const classifyGeminiError = (error, model, apiKey) => {
    if (error instanceof GeminiServiceError || error instanceof ValidationError) {
        return error;
    }

    const info = extractUpstreamErrorDetails(error, apiKey);
    const lowerMsg = info.message.toLowerCase();

    if (isTimeoutError(error, info.causeCode)) {
        return new GeminiServiceError(
            "Google Gemini API request timed out.",
            504,
            "GEMINI_TIMEOUT",
            info.causeCode ? { cause: info.causeCode } : undefined
        );
    }

    if (isNetworkFailure(error, info.causeCode)) {
        return new GeminiServiceError(
            "Unable to reach the Google Gemini API due to a network connection failure.",
            503,
            "GEMINI_NETWORK_ERROR",
            info.causeCode ? { cause: info.causeCode } : undefined
        );
    }

    if (
        info.reason === "API_KEY_INVALID" ||
        info.status === 401 ||
        lowerMsg.includes("api key not valid") ||
        lowerMsg.includes("api_key_invalid") ||
        lowerMsg.includes("invalid api key") ||
        lowerMsg.includes("unregistered callers")
    ) {
        return new GeminiServiceError(
            "Gemini authentication failed: invalid or unauthorized GEMINI_API_KEY.",
            401,
            "INVALID_GEMINI_API_KEY"
        );
    }

    if (
        info.status === 404 ||
        info.apiStatus === "NOT_FOUND" ||
        lowerMsg.includes("is not found for api version") ||
        lowerMsg.includes("not supported for generatecontent") ||
        (lowerMsg.includes("model") && (lowerMsg.includes("not found") || lowerMsg.includes("invalid") || lowerMsg.includes("unavailable")))
    ) {
        return new GeminiServiceError(
            `Configured Gemini model "${model}" is invalid or unavailable.`,
            400,
            "INVALID_GEMINI_MODEL",
            { model }
        );
    }

    if (info.status === 429 || info.apiStatus === "RESOURCE_EXHAUSTED") {
        const isQuotaExhausted =
            lowerMsg.includes("quota") ||
            lowerMsg.includes("free_tier") ||
            lowerMsg.includes("limit: 0") ||
            lowerMsg.includes("perday");

        if (isQuotaExhausted) {
            return new GeminiServiceError(
                "Gemini free-tier quota exceeded. Verify your usage limits in Google AI Studio.",
                429,
                "GEMINI_QUOTA_EXCEEDED",
                { model, upstreamMessage: info.message }
            );
        }

        return new GeminiServiceError(
            "Gemini API rate limit exceeded. Please wait briefly and retry.",
            429,
            "GEMINI_RATE_LIMIT_EXCEEDED",
            { model, upstreamMessage: info.message }
        );
    }

    if (info.status === 403) {
        return new GeminiServiceError(
            `Gemini API access denied: ${info.message}`,
            403,
            "GEMINI_ACCESS_DENIED"
        );
    }

    if (info.status === 503 || info.status === 502 || info.status === 500 || info.apiStatus === "UNAVAILABLE") {
        return new GeminiServiceError(
            `Gemini API service unavailable: ${info.message}`,
            503,
            "GEMINI_SERVICE_UNAVAILABLE"
        );
    }

    return new GeminiServiceError(
        `Gemini API request failed: ${info.message}`,
        info.status && info.status >= 400 && info.status < 600 ? info.status : 502,
        "GEMINI_API_ERROR"
    );
};

const isRetryableGeminiError = (classifiedError) => {
    const retryableCodes = new Set([
        "GEMINI_RATE_LIMIT_EXCEEDED",
        "GEMINI_SERVICE_UNAVAILABLE",
        "GEMINI_NETWORK_ERROR",
        "GEMINI_TIMEOUT",
        "GEMINI_RESPONSE_PARSE_ERROR",
        "GEMINI_INVALID_RESPONSE"
    ]);
    return retryableCodes.has(classifiedError?.code);
};

export const prepareProjectContextForGemini = (files, options = {}) => prepareProjectContext(files, options);

const parseGeminiJsonResponse = (response) => {
    const rawText = typeof response?.text === "string" ? response.text.trim() : "";

    if (!rawText) {
        const blockReason = response?.promptFeedback?.blockReason;
        throw new GeminiServiceError(
            blockReason
                ? `Gemini returned an empty response (blocked: ${blockReason}).`
                : "Gemini returned an empty response.",
            502,
            "GEMINI_RESPONSE_PARSE_ERROR"
        );
    }

    return parseJsonResponseText(
        rawText,
        (msg) => new GeminiServiceError(
            msg.replace("Provider", "Gemini").replace("provider", "Gemini"),
            502,
            "GEMINI_RESPONSE_PARSE_ERROR"
        )
    );
};

export const validateAnalysisResult = (data) =>
    validateNormalizedAnalysisResult(
        data,
        (message, details) => new GeminiServiceError(
            message.replace(/^Analysis/, "Gemini analysis"),
            502,
            "GEMINI_INVALID_RESPONSE",
            details
        )
    );

export const testGeminiConnection = async () => {
    const { apiKey, model, timeoutMs } = getGeminiConfig();
    const ai = createGeminiClient(apiKey);
    const prompt = "Confirm that the Google Gemini API connection is working in one concise sentence.";

    try {
        const response = await executeWithBoundedRetries({
            operation: async (abortSignal) => {
                const res = await ai.models.generateContent({
                    model,
                    contents: prompt,
                    config: {
                        temperature: 0,
                        maxOutputTokens: 128,
                        abortSignal
                    }
                });

                const text = typeof res?.text === "string" ? res.text.trim() : "";
                if (!text) {
                    throw new GeminiServiceError(
                        "Gemini API responded without text content.",
                        502,
                        "GEMINI_RESPONSE_PARSE_ERROR"
                    );
                }

                return res;
            },
            classifyError: (err) => classifyGeminiError(err, model, apiKey),
            shouldRetry: () => false,
            maxRetries: 0,
            timeoutMs,
            createTimeoutError: () => new GeminiServiceError(
                "Google Gemini API request timed out.",
                504,
                "GEMINI_TIMEOUT"
            )
        });

        const text = response.text.trim();
        console.log("[Gemini] Connected successfully");

        return {
            connected: true,
            status: "connected",
            model,
            modelVersion: response.modelVersion || null,
            prompt,
            response: text,
            usage: normalizeUsageMetadata(response.usageMetadata)
        };
    } catch (error) {
        const classified = classifyGeminiError(error, model, apiKey);
        console.error(`[Gemini] Connection test failed (${classified.code}): ${classified.message}`);
        throw classified;
    }
};

export const analyzeProjectWithGemini = async (extractedFiles, options = {}) => {
    let config;
    try {
        config = getGeminiConfig();
    } catch (configError) {
        const classified = classifyGeminiError(configError, DEFAULT_GEMINI_MODEL, "");
        console.error(`[Gemini] Project analysis failed (${classified.code}): ${classified.message}`);
        throw classified;
    }

    const { apiKey, model, maxRetries, retryDelayMs, timeoutMs } = config;
    const projectContext = options.projectContext
        || prepareProjectContextForGemini(extractedFiles, {
            partialRuleFindings: options.partialRuleFindings
        });
    const ai = createGeminiClient(apiKey);
    const prompt = buildAnalysisPrompt(projectContext);

    try {
        const { parsed, response } = await executeWithBoundedRetries({
            operation: async (abortSignal) => {
                const res = await ai.models.generateContent({
                    model,
                    contents: prompt,
                    config: {
                        systemInstruction: ANALYSIS_SYSTEM_INSTRUCTION,
                        temperature: 0.1,
                        responseMimeType: "application/json",
                        responseSchema: ANALYSIS_RESPONSE_SCHEMA,
                        abortSignal
                    }
                });

                const rawParsed = parseGeminiJsonResponse(res);
                const analysis = validateAnalysisResult(rawParsed);
                return { parsed: analysis, response: res };
            },
            classifyError: (err) => classifyGeminiError(err, model, apiKey),
            shouldRetry: isRetryableGeminiError,
            maxRetries,
            baseDelayMs: retryDelayMs,
            maxDelayMs: 3000,
            timeoutMs,
            createTimeoutError: () => new GeminiServiceError(
                "Google Gemini API request timed out.",
                504,
                "GEMINI_TIMEOUT"
            )
        });

        return {
            model,
            modelVersion: response.modelVersion || null,
            inspectedFiles: projectContext.inspectedFiles.map((f) => f.path),
            projectStructure: projectContext.projectStructure,
            excludedRulesApplied: projectContext.excludedRulesApplied,
            analysis: parsed,
            usage: normalizeUsageMetadata(response.usageMetadata)
        };
    } catch (error) {
        const classified = classifyGeminiError(error, model, apiKey);
        console.error(`[Gemini] Project analysis failed (${classified.code}): ${classified.message}`);
        throw classified;
    }
};

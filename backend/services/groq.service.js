import crypto from "node:crypto";
import Groq from "groq-sdk";

import { ValidationError } from "../utils/fileValidator.js";
import {
    ANALYSIS_JSON_SCHEMA,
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

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const DEFAULT_GROQ_TIMEOUT_MS = 25000;
const DEFAULT_GROQ_MAX_RETRIES = 1;
const DEFAULT_GROQ_RETRY_DELAY_MS = 1000;
const MODEL_VERIFICATION_TTL_MS = 5 * 60 * 1000;

const verifiedModelCache = new Map();

export class GroqServiceError extends Error {
    constructor(message, status = 500, code = "GROQ_ERROR", details = undefined) {
        super(message);
        this.name = "GroqServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

export const getGroqConfig = () => {
    const apiKey = process.env.GROQ_API_KEY ? process.env.GROQ_API_KEY.trim() : "";
    const configuredModel = process.env.GROQ_MODEL ? process.env.GROQ_MODEL.trim() : "";
    const model = configuredModel || DEFAULT_GROQ_MODEL;

    if (!apiKey) {
        throw new GroqServiceError(
            "Missing Groq API key (GROQ_API_KEY) in environment configuration.",
            500,
            "MISSING_GROQ_API_KEY"
        );
    }

    const maxRetries = parseBoundedPositiveInt(
        process.env.GROQ_MAX_RETRIES,
        DEFAULT_GROQ_MAX_RETRIES,
        2
    );
    const retryDelayMs = parseBoundedPositiveInt(
        process.env.GROQ_RETRY_DELAY,
        DEFAULT_GROQ_RETRY_DELAY_MS,
        3000
    );
    const timeoutMs = parseBoundedPositiveInt(
        process.env.GROQ_REQUEST_TIMEOUT_MS || process.env.AI_REQUEST_TIMEOUT_MS,
        DEFAULT_GROQ_TIMEOUT_MS,
        60000
    );

    return { apiKey, model, maxRetries, retryDelayMs, timeoutMs };
};

const createGroqClient = (apiKey, timeoutMs) =>
    new Groq({
        apiKey,
        timeout: timeoutMs,
        maxRetries: 0
    });

const getCacheKey = (apiKey, model) => {
    const keyDigest = crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
    return `${keyDigest}:${model}`;
};

const extractGroqErrorDetails = (error, apiKey) => {
    const status = typeof error?.status === "number"
        ? error.status
        : typeof error?.statusCode === "number"
            ? error.statusCode
            : null;

    const rawMessage =
        error?.error?.error?.message ||
        error?.error?.message ||
        error?.message ||
        "Groq API request failed.";

    const apiCode = error?.error?.error?.code || error?.error?.code || error?.code || null;

    return {
        status,
        apiCode,
        message: sanitizeSensitiveText(String(rawMessage), [apiKey]),
        causeCode: error?.cause?.cause?.code || error?.cause?.code || error?.code || null
    };
};

const classifyGroqError = (error, model, apiKey) => {
    if (error instanceof GroqServiceError || error instanceof ValidationError) {
        return error;
    }

    const info = extractGroqErrorDetails(error, apiKey);
    const lowerMsg = info.message.toLowerCase();

    if (isTimeoutError(error, info.causeCode)) {
        return new GroqServiceError(
            "Groq API request timed out.",
            504,
            "GROQ_TIMEOUT",
            info.causeCode ? { cause: info.causeCode } : undefined
        );
    }

    if (isNetworkFailure(error, info.causeCode)) {
        return new GroqServiceError(
            "Unable to reach the Groq API due to a network connection failure.",
            503,
            "GROQ_NETWORK_ERROR",
            info.causeCode ? { cause: info.causeCode } : undefined
        );
    }

    if (
        info.status === 401 ||
        info.apiCode === "invalid_api_key" ||
        lowerMsg.includes("invalid api key") ||
        lowerMsg.includes("unauthorized")
    ) {
        return new GroqServiceError(
            "Groq authentication failed: invalid or unauthorized GROQ_API_KEY.",
            401,
            "INVALID_GROQ_API_KEY"
        );
    }

    if (
        info.status === 404 ||
        info.apiCode === "model_not_found" ||
        info.apiCode === "model_decommissioned" ||
        (lowerMsg.includes("model") && (
            lowerMsg.includes("not found") ||
            lowerMsg.includes("does not exist") ||
            lowerMsg.includes("decommissioned") ||
            lowerMsg.includes("unavailable")
        ))
    ) {
        verifiedModelCache.delete(getCacheKey(apiKey, model));
        return new GroqServiceError(
            `Configured Groq model "${model}" is invalid or unavailable.`,
            400,
            "INVALID_GROQ_MODEL",
            { model }
        );
    }

    if (info.status === 429 || info.apiCode === "rate_limit_exceeded") {
        const isPerMinuteRateLimit =
            lowerMsg.includes("per minute") ||
            lowerMsg.includes("tpm") ||
            lowerMsg.includes("rpm");

        const isQuotaExhausted =
            !isPerMinuteRateLimit && (
                lowerMsg.includes("quota") ||
                lowerMsg.includes("billing") ||
                lowerMsg.includes("credit") ||
                lowerMsg.includes("per day") ||
                lowerMsg.includes("tpd") ||
                lowerMsg.includes("rpd")
            );

        if (isQuotaExhausted) {
            return new GroqServiceError(
                "Groq free-tier quota exceeded.",
                429,
                "GROQ_QUOTA_EXCEEDED",
                { model, upstreamMessage: info.message }
            );
        }

        return new GroqServiceError(
            "Groq API rate limit exceeded. Please wait briefly and retry.",
            429,
            "GROQ_RATE_LIMIT_EXCEEDED",
            { model, upstreamMessage: info.message }
        );
    }

    if (info.status === 403) {
        return new GroqServiceError(
            `Groq API access denied: ${info.message}`,
            403,
            "GROQ_ACCESS_DENIED"
        );
    }

    if (info.status === 503 || info.status === 502 || info.status === 500) {
        return new GroqServiceError(
            `Groq API service unavailable: ${info.message}`,
            503,
            "GROQ_SERVICE_UNAVAILABLE"
        );
    }

    return new GroqServiceError(
        `Groq API request failed: ${info.message}`,
        info.status && info.status >= 400 && info.status < 600 ? info.status : 502,
        "GROQ_API_ERROR"
    );
};

const isRetryableGroqError = (classifiedError) => {
    const retryableCodes = new Set([
        "GROQ_RATE_LIMIT_EXCEEDED",
        "GROQ_SERVICE_UNAVAILABLE",
        "GROQ_NETWORK_ERROR",
        "GROQ_TIMEOUT",
        "GROQ_RESPONSE_PARSE_ERROR",
        "GROQ_INVALID_RESPONSE"
    ]);
    return retryableCodes.has(classifiedError?.code);
};

const verifyGroqModelAvailability = async (client, model, apiKey, timeoutMs, forceRefresh = false) => {
    const cacheKey = getCacheKey(apiKey, model);
    const cachedAt = verifiedModelCache.get(cacheKey);
    if (!forceRefresh && cachedAt && (Date.now() - cachedAt) < MODEL_VERIFICATION_TTL_MS) {
        return;
    }

    const modelsResponse = await executeWithBoundedRetries({
        operation: (signal) => client.models.list({ signal }),
        classifyError: (err) => classifyGroqError(err, model, apiKey),
        shouldRetry: () => false,
        maxRetries: 0,
        timeoutMs,
        createTimeoutError: () => new GroqServiceError(
            "Groq API model verification timed out.",
            504,
            "GROQ_TIMEOUT"
        )
    });

    const availableModels = Array.isArray(modelsResponse?.data) ? modelsResponse.data : [];
    const matchedModel = availableModels.find((entry) => entry?.id === model);

    if (!matchedModel || matchedModel.active === false) {
        throw new GroqServiceError(
            `Configured Groq model "${model}" is invalid or unavailable.`,
            400,
            "INVALID_GROQ_MODEL",
            { model }
        );
    }

    verifiedModelCache.set(cacheKey, Date.now());
};

const parseGroqJsonResponse = (response) => {
    const rawText = typeof response?.choices?.[0]?.message?.content === "string"
        ? response.choices[0].message.content.trim()
        : "";

    return parseJsonResponseText(
        rawText,
        (msg) => new GroqServiceError(
            msg.replace("Provider", "Groq").replace("provider", "Groq"),
            502,
            "GROQ_RESPONSE_PARSE_ERROR"
        )
    );
};

export const validateGroqAnalysisResult = (data) =>
    validateNormalizedAnalysisResult(
        data,
        (message, details) => new GroqServiceError(
            message.replace(/^Analysis/, "Groq analysis"),
            502,
            "GROQ_INVALID_RESPONSE",
            details
        )
    );

export const testGroqConnection = async () => {
    const { apiKey, model, timeoutMs } = getGroqConfig();
    const client = createGroqClient(apiKey, timeoutMs);
    const prompt = "Confirm that the Groq API connection is working in one concise sentence.";

    try {
        await verifyGroqModelAvailability(client, model, apiKey, timeoutMs, true);

        const response = await executeWithBoundedRetries({
            operation: async (signal) => {
                const res = await client.chat.completions.create(
                    {
                        model,
                        temperature: 0,
                        max_completion_tokens: 256,
                        messages: [{ role: "user", content: prompt }]
                    },
                    { signal }
                );

                const text = typeof res?.choices?.[0]?.message?.content === "string"
                    ? res.choices[0].message.content.trim()
                    : "";

                if (!text) {
                    throw new GroqServiceError(
                        "Groq API responded without text content.",
                        502,
                        "GROQ_RESPONSE_PARSE_ERROR"
                    );
                }

                return res;
            },
            classifyError: (err) => classifyGroqError(err, model, apiKey),
            shouldRetry: () => false,
            maxRetries: 0,
            timeoutMs,
            createTimeoutError: () => new GroqServiceError(
                "Groq API request timed out.",
                504,
                "GROQ_TIMEOUT"
            )
        });

        const text = response.choices[0].message.content.trim();
        console.log("[Groq] Connected successfully");

        return {
            connected: true,
            status: "connected",
            model,
            modelVersion: response.model || model,
            prompt,
            response: text,
            usage: normalizeUsageMetadata(response.usage)
        };
    } catch (error) {
        const classified = classifyGroqError(error, model, apiKey);
        console.error(`[Groq] Connection test failed (${classified.code}): ${classified.message}`);
        throw classified;
    }
};

export const analyzeProjectWithGroq = async (extractedFiles, options = {}) => {
    let config;
    try {
        config = getGroqConfig();
    } catch (configError) {
        const classified = classifyGroqError(configError, DEFAULT_GROQ_MODEL, "");
        console.error(`[Groq] Project analysis failed (${classified.code}): ${classified.message}`);
        throw classified;
    }

    const { apiKey, model, maxRetries, retryDelayMs, timeoutMs } = config;
    const projectContext = options.projectContext
        || prepareProjectContext(extractedFiles, {
            partialRuleFindings: options.partialRuleFindings
        });
    const client = createGroqClient(apiKey, timeoutMs);
    const prompt = buildAnalysisPrompt(projectContext);

    try {
        await verifyGroqModelAvailability(client, model, apiKey, timeoutMs);

        const { parsed, response } = await executeWithBoundedRetries({
            operation: async (signal) => {
                const basePayload = {
                    model,
                    temperature: 0.1,
                    max_completion_tokens: 2048,
                    ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {})
                };

                let res;
                try {
                    res = await client.chat.completions.create(
                        {
                            ...basePayload,
                            response_format: {
                                type: "json_schema",
                                json_schema: {
                                    name: "project_deployment_analysis",
                                    strict: true,
                                    schema: ANALYSIS_JSON_SCHEMA
                                }
                            },
                            messages: [
                                { role: "system", content: ANALYSIS_SYSTEM_INSTRUCTION },
                                { role: "user", content: prompt }
                            ]
                        },
                        { signal }
                    );
                } catch (err) {
                    const errMsg = String(err?.message || "").toLowerCase();
                    if (err?.status === 400 && errMsg.includes("json_schema")) {
                        res = await client.chat.completions.create(
                            {
                                ...basePayload,
                                response_format: { type: "json_object" },
                                messages: [
                                    {
                                        role: "system",
                                        content: `${ANALYSIS_SYSTEM_INSTRUCTION}\n\nJSON Schema:\n${JSON.stringify(ANALYSIS_JSON_SCHEMA)}`
                                    },
                                    { role: "user", content: prompt }
                                ]
                            },
                            { signal }
                        );
                    } else {
                        throw err;
                    }
                }

                const rawParsed = parseGroqJsonResponse(res);
                const analysis = validateGroqAnalysisResult(rawParsed);
                return { parsed: analysis, response: res };
            },
            classifyError: (err) => classifyGroqError(err, model, apiKey),
            shouldRetry: isRetryableGroqError,
            maxRetries,
            baseDelayMs: retryDelayMs,
            maxDelayMs: 3000,
            timeoutMs,
            createTimeoutError: () => new GroqServiceError(
                "Groq API request timed out.",
                504,
                "GROQ_TIMEOUT"
            )
        });

        return {
            model,
            modelVersion: response.model || model,
            inspectedFiles: projectContext.inspectedFiles.map((f) => f.path),
            projectStructure: projectContext.projectStructure,
            excludedRulesApplied: projectContext.excludedRulesApplied,
            analysis: parsed,
            usage: normalizeUsageMetadata(response.usage)
        };
    } catch (error) {
        const classified = classifyGroqError(error, model, apiKey);
        console.error(`[Groq] Project analysis failed (${classified.code}): ${classified.message}`);
        throw classified;
    }
};

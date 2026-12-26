import mongoose from "mongoose";

import { DeploymentError } from "../models/deploymentError.model.js";
import { analyzeDeploymentError } from "./rule-based/errorAnalyzer.service.js";
import { redactSensitiveMessage } from "../utils/analysisLogger.js";

const toObjectId = (id) => {
    if (id instanceof mongoose.Types.ObjectId) return id;
    if (typeof id === "string" && mongoose.isValidObjectId(id)) {
        return new mongoose.Types.ObjectId(id);
    }
    return null;
};

const sanitizeErrorMessage = (rawMessage) => {
    const text = String(rawMessage || "Deployment error occurred.")
        .replace(/\r?\n\s+at\s+.+/g, "")
        .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
        .replace(/\b(?:gh[pousr]_|github_pat_|rnd_|cfut_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g, "[REDACTED]");
    return redactSensitiveMessage(text).trim().slice(0, 1000);
};

const STATIC_ERROR_CATEGORIES = Object.freeze({
    VALIDATION: "validation",
    UNSUPPORTED_FRAMEWORK: "compatibility",
    MISSING_BUILD_CONFIGURATION: "configuration",
    PROVIDER_AUTH: "authentication",
    RATE_LIMIT: "rate_limit",
    NETWORK: "network",
    BUILD_FAILURE: "build",
    TIMEOUT: "timeout",
    DATABASE: "database",
    UNCERTAIN_EXTERNAL: "uncertain_external",
    PROVIDER_UNAVAILABLE: "provider_adapter",
    WORKER_EXECUTION: "worker_execution"
});

const classifyDeterministicError = async ({ errorCode, message }) => {
    const code = String(errorCode || "").toUpperCase();

    if (code.includes("ADAPTER_NOT_IMPLEMENTED")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.PROVIDER_UNAVAILABLE,
            retryable: false,
            suggestedAction:
                "Asynchronous provider execution adapters will be enabled in Phase 11.3+."
        };
    }
    if (code.includes("UNSUPPORTED_PROVIDER") || code.includes("UNSUPPORTED_FRAMEWORK")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.UNSUPPORTED_FRAMEWORK,
            retryable: false,
            suggestedAction: "Select a compatible hosting provider for this framework."
        };
    }
    if (code.includes("BUILD_CONFIGURATION") || code.includes("OUTPUT_DIR") || code.includes("FRAMEWORK_METADATA")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.MISSING_BUILD_CONFIGURATION,
            retryable: false,
            suggestedAction: "Verify project framework and build configuration before retrying."
        };
    }
    if (code.includes("AUTH") || code.includes("CREDENTIAL") || code.includes("PERMISSION")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.PROVIDER_AUTH,
            retryable: false,
            suggestedAction: "Check provider credentials and repository access permissions."
        };
    }
    if (code.includes("RATE_LIMIT")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.RATE_LIMIT,
            retryable: true,
            suggestedAction: "Wait for the provider cooldown period before retrying."
        };
    }
    if (code.includes("TIMEOUT")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.TIMEOUT,
            retryable: false,
            suggestedAction: "Inspect provider deployment status before retrying to avoid duplicates."
        };
    }
    if (code.includes("NETWORK")) {
        return {
            errorCode: code,
            category: STATIC_ERROR_CATEGORIES.NETWORK,
            retryable: false,
            suggestedAction: "Verify provider status before retrying in case the request succeeded remotely."
        };
    }
    if (code.includes("UNCERTAIN") || code.includes("RECOVERY")) {
        return {
            errorCode: code || "UNCERTAIN_EXTERNAL_OPERATION",
            category: STATIC_ERROR_CATEGORIES.UNCERTAIN_EXTERNAL,
            retryable: false,
            suggestedAction: "Reconcile external provider state before starting a new deployment."
        };
    }
    if (code.includes("MONGO") || code.includes("DATABASE") || code.includes("PERSISTENCE")) {
        return {
            errorCode: code || "DATABASE_PERSISTENCE_ERROR",
            category: STATIC_ERROR_CATEGORIES.DATABASE,
            retryable: false,
            suggestedAction: "Check MongoDB connectivity and run deployment reconciliation."
        };
    }

    // Reuse existing deterministic rule-based error analyzer with AI strictly disabled.
    const ruleResult = await analyzeDeploymentError(message, {
        allowAiFallback: false
    }).catch(() => null);

    if (ruleResult?.matched && ruleResult.primaryMatch) {
        const match = ruleResult.primaryMatch;
        return {
            errorCode: match.errorCode || code || "BUILD_FAILURE",
            category: match.category || STATIC_ERROR_CATEGORIES.BUILD_FAILURE,
            retryable: Boolean(match.retryEligible),
            suggestedAction: Array.isArray(match.recommendedSolution)
                ? match.recommendedSolution[0] || null
                : null
        };
    }

    return {
        errorCode: code || "WORKER_EXECUTION_ERROR",
        category: STATIC_ERROR_CATEGORIES.WORKER_EXECUTION,
        retryable: false,
        suggestedAction: "Review deployment logs and configuration before retrying."
    };
};

/**
 * Persists a sanitized, structured error in `deployment_errors`.
 * Deduplicates repeated delivery of the same `(deploymentId, errorCode, stage)`.
 * Best-effort: never throws.
 */
export const recordDeploymentError = async ({
    deploymentId,
    projectId,
    userId,
    provider,
    errorCode = "WORKER_EXECUTION_ERROR",
    stage = null,
    message,
    retryable = undefined,
    suggestedAction = undefined
}) => {
    try {
        const depOid = toObjectId(deploymentId);
        const projOid = toObjectId(projectId);
        const userOid = toObjectId(userId);
        if (!depOid || !projOid || !userOid || !provider) {
            return null;
        }

        const safeMessage = sanitizeErrorMessage(message);
        const safeStage = stage ? String(stage).trim().slice(0, 80) : null;
        const classified = await classifyDeterministicError({
            errorCode,
            message: safeMessage
        });

        const finalErrorCode = String(classified.errorCode || errorCode)
            .trim()
            .slice(0, 100);

        // Deduplicate repeated failure reports for the same deployment + code + stage.
        const existing = await DeploymentError.findOne({
            deploymentId: depOid,
            errorCode: finalErrorCode,
            stage: safeStage
        }).lean();

        if (existing) {
            return existing;
        }

        return await DeploymentError.create({
            deploymentId: depOid,
            projectId: projOid,
            userId: userOid,
            provider,
            errorCode: finalErrorCode,
            category: String(classified.category || "worker_execution").slice(0, 80),
            stage: safeStage,
            message: safeMessage,
            retryable: typeof retryable === "boolean" ? retryable : Boolean(classified.retryable),
            suggestedAction:
                suggestedAction !== undefined
                    ? suggestedAction
                        ? String(suggestedAction).slice(0, 500)
                        : null
                    : classified.suggestedAction
                      ? String(classified.suggestedAction).slice(0, 500)
                      : null,
            resolved: false,
            resolvedAt: null
        });
    } catch {
        return null;
    }
};

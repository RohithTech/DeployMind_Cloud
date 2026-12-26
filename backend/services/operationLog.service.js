import { OperationLog } from "../models/operationLog.model.js";

const MAX_MESSAGE_LEN = 500;
const MAX_METADATA_KEYS = 20;
const MAX_METADATA_STRING_LEN = 200;
const SENSITIVE_KEY_PATTERN =
    /token|secret|password|apikey|api_key|authorization|cookie|credential|stack|source|content|files|privatekey|private_key/i;

const sanitizeMetadataValue = (value, depth = 0) => {
    if (value === null || value === undefined) return value;
    if (typeof value === "boolean" || typeof value === "number") {
        return Number.isFinite(value) || typeof value === "boolean" ? value : null;
    }
    if (typeof value === "string") {
        return value
            .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
            .replace(/\b(?:gh[pousr]_|github_pat_|rnd_|cfut_|AKIA|sk_live_|sk-proj-)[A-Za-z0-9_-]+\b/g, "[REDACTED]")
            .slice(0, MAX_METADATA_STRING_LEN);
    }
    if (depth >= 2) {
        return "[truncated]";
    }
    if (Array.isArray(value)) {
        return value.slice(0, 10).map((item) => sanitizeMetadataValue(item, depth + 1));
    }
    if (typeof value === "object") {
        const sanitized = {};
        let count = 0;
        for (const [key, entry] of Object.entries(value)) {
            if (count >= MAX_METADATA_KEYS) break;
            if (SENSITIVE_KEY_PATTERN.test(key)) continue;
            sanitized[key] = sanitizeMetadataValue(entry, depth + 1);
            count += 1;
        }
        return sanitized;
    }
    return null;
};

export const sanitizeOperationMetadata = (metadata) => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
        return null;
    }
    return sanitizeMetadataValue(metadata, 0);
};

export const recordOperationLog = async ({
    userId,
    uploadId = null,
    projectId = null,
    operationId = null,
    operationType,
    stage,
    level = "info",
    message,
    errorCode = null,
    durationMs = null,
    metadata = null
}) => {
    try {
        if (!userId || !operationType || !stage || !message) return null;
        return await OperationLog.create({
            userId,
            uploadId,
            projectId,
            operationId,
            operationType,
            stage,
            level,
            message: String(message)
                .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
                .slice(0, MAX_MESSAGE_LEN),
            errorCode: errorCode ? String(errorCode).slice(0, 80) : null,
            durationMs: typeof durationMs === "number" && durationMs >= 0 ? Math.round(durationMs) : null,
            metadata: sanitizeOperationMetadata(metadata)
        });
    } catch {
        // Best-effort logging: never fail a real operation because logging failed.
        return null;
    }
};

export const getOperationLogsForUpload = async ({
    uploadId,
    userId,
    limit = 50
}) => {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    return OperationLog.find({ uploadId, userId })
        .sort({ createdAt: 1 })
        .limit(safeLimit)
        .select("-__v")
        .lean();
};

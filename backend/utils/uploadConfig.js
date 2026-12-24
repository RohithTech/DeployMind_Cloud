/**
 * Centralized, environment-configurable upload and ZIP safety limits.
 * Never hardcode 20 MB or 1000-file limits inside controllers, middleware, or services.
 */

const parsePositiveInt = (raw, fallback) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const MB = 1024 * 1024;

export const formatByteLimit = (bytes) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes >= 1024 * MB) {
        const gb = bytes / (1024 * MB);
        return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
    }
    if (bytes >= MB) {
        const mb = bytes / MB;
        return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
        return `${Math.round(bytes / 1024)} KB`;
    }
    return `${bytes} B`;
};

const maxUploadSizeMb = parsePositiveInt(process.env.MAX_UPLOAD_SIZE_MB, 1024);
const maxExtractedSizeMb = parsePositiveInt(process.env.MAX_EXTRACTED_SIZE_MB, 2048);
const maxSourceFileSizeMb = parsePositiveInt(process.env.MAX_SOURCE_FILE_SIZE_MB, 95);
const maxSourceFiles = parsePositiveInt(process.env.MAX_SOURCE_FILES, 25000);
const maxZipEntries = parsePositiveInt(process.env.MAX_ZIP_ENTRIES, 100000);
const uploadRequestTimeoutMs = parsePositiveInt(
    process.env.UPLOAD_REQUEST_TIMEOUT_MS,
    10 * 60 * 1000
);

export const UPLOAD_LIMITS = Object.freeze({
    maxUploadSizeMb,
    maxUploadSizeBytes: maxUploadSizeMb * MB,
    maxUploadSizeLabel: formatByteLimit(maxUploadSizeMb * MB),

    maxExtractedSizeMb,
    maxExtractedBytes: maxExtractedSizeMb * MB,
    maxExtractedSizeLabel: formatByteLimit(maxExtractedSizeMb * MB),

    maxSourceFileSizeMb,
    maxSourceFileBytes: maxSourceFileSizeMb * MB,
    maxSourceFileSizeLabel: formatByteLimit(maxSourceFileSizeMb * MB),

    maxSourceFiles,
    maxZipEntries,
    uploadRequestTimeoutMs
});

export const getPublicUploadLimits = () => ({
    maxUploadSizeBytes: UPLOAD_LIMITS.maxUploadSizeBytes,
    maxUploadSizeLabel: UPLOAD_LIMITS.maxUploadSizeLabel,
    maxExtractedBytes: UPLOAD_LIMITS.maxExtractedBytes,
    maxExtractedSizeLabel: UPLOAD_LIMITS.maxExtractedSizeLabel,
    maxSourceFileBytes: UPLOAD_LIMITS.maxSourceFileBytes,
    maxSourceFileSizeLabel: UPLOAD_LIMITS.maxSourceFileSizeLabel,
    maxSourceFiles: UPLOAD_LIMITS.maxSourceFiles,
    maxZipEntries: UPLOAD_LIMITS.maxZipEntries,
    uploadRequestTimeoutMs: UPLOAD_LIMITS.uploadRequestTimeoutMs
});

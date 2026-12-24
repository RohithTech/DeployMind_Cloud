import fs from "node:fs/promises";
import path from "node:path";
import { UPLOAD_LIMITS } from "./uploadConfig.js";

export const MAX_UPLOAD_SIZE_BYTES = UPLOAD_LIMITS.maxUploadSizeBytes;

const ALLOWED_ZIP_MIME_TYPES = new Set([
    "application/zip",
    "application/x-zip-compressed",
    "application/x-zip",
    "multipart/x-zip",
    "application/octet-stream"
]);

const ZIP_SIGNATURES = [
    Buffer.from([0x50, 0x4b, 0x03, 0x04]), // Standard ZIP local file header
    Buffer.from([0x50, 0x4b, 0x05, 0x06]), // Empty ZIP archive
    Buffer.from([0x50, 0x4b, 0x07, 0x08])  // Spanned ZIP archive
];

const EXCLUDED_DIRS = new Set([
    ".git",
    "node_modules",
    "__macosx",
    ".cache",
    ".vite",
    ".tmp",
    ".temp",
    "coverage",
    "__pycache__"
]);

const EXCLUDED_MULTI_SEGMENT_PREFIXES = [
    ".next/cache"
];

const EXCLUDED_FILE_PATTERNS = [
    /^\.env$/i,
    /^\.env\.(?!example$|sample$|template$).+/i,
    /^\.ds_store$/i,
    /^thumbs\.db$/i,
    /^desktop\.ini$/i,
    /\.(tmp|temp|bak|swp|swo|pem|key|p12|pfx)$/i,
    /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i
];

const SOURCE_FILE_EXTENSIONS = new Set([
    ".html", ".htm", ".css", ".scss", ".sass", ".less",
    ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
    ".json", ".md", ".txt", ".yml", ".yaml", ".xml", ".svg",
    ".py", ".java", ".go", ".rs", ".rb", ".php", ".c", ".cpp", ".h",
    ".sh", ".sql", ".toml", ".ini", ".vue", ".svelte", ".astro"
]);

const CREDENTIAL_PATTERNS = [
    { name: "GitHub Personal Access Token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { name: "GitHub Fine-Grained Token", regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { name: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "Private Key Block", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
    { name: "Slack Token", regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
    { name: "Secret API Key", regex: /\b(?:sk_live_|sk-proj-)[A-Za-z0-9_-]{16,}\b/ }
];

export class ValidationError extends Error {
    constructor(message, status = 400, code = "VALIDATION_ERROR", details = undefined) {
        super(message);
        this.name = "ValidationError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

export const isValidRepoName = (name) => (
    typeof name === "string" &&
    /^[a-zA-Z0-9._-]{1,100}$/.test(name) &&
    name !== "." &&
    name !== ".." &&
    !name.endsWith(".git")
);

export const normalizeVisibility = (rawVisibility) => {
    if (rawVisibility === undefined || rawVisibility === null || rawVisibility === "") {
        return "private";
    }

    if (typeof rawVisibility !== "string") {
        throw new ValidationError(
            "Visibility must be 'public' or 'private'.",
            400,
            "INVALID_VISIBILITY"
        );
    }

    const normalized = rawVisibility.trim().toLowerCase();
    if (normalized !== "public" && normalized !== "private") {
        throw new ValidationError(
            "Visibility must be 'public' or 'private'.",
            400,
            "INVALID_VISIBILITY"
        );
    }

    return normalized;
};

export const isAllowedZipUpload = (file) => {
    if (!file || typeof file.originalname !== "string") {
        return false;
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== ".zip") {
        return false;
    }

    const mime = (file.mimetype || "").toLowerCase();
    return !mime || ALLOWED_ZIP_MIME_TYPES.has(mime);
};

export const validateZipFileSignature = async (filePath) => {
    let handle;
    try {
        const stats = await fs.stat(filePath);
        if (!stats.isFile() || stats.size === 0) {
            throw new ValidationError("Uploaded ZIP file is empty.", 400, "INVALID_ZIP");
        }
        if (stats.size > MAX_UPLOAD_SIZE_BYTES) {
            throw new ValidationError(
                `Uploaded ZIP file exceeds the ${UPLOAD_LIMITS.maxUploadSizeLabel} limit.`,
                413,
                "FILE_TOO_LARGE"
            );
        }
        if (stats.size < 4) {
            throw new ValidationError(
                "Uploaded file is not a valid ZIP archive.",
                400,
                "INVALID_ZIP"
            );
        }

        handle = await fs.open(filePath, "r");
        const header = Buffer.alloc(4);
        await handle.read(header, 0, 4, 0);

        const matchesSignature = ZIP_SIGNATURES.some((sig) => header.equals(sig));
        if (!matchesSignature) {
            throw new ValidationError(
                "Invalid file signature: uploaded file is not a valid ZIP archive.",
                400,
                "INVALID_ZIP_SIGNATURE"
            );
        }
    } finally {
        if (handle) {
            await handle.close();
        }
    }
};

export const shouldExcludeRelativePath = (relativePosixPath) => {
    const segments = relativePosixPath.split("/").filter(Boolean);
    if (segments.length === 0) {
        return true;
    }

    const lowered = segments.map((s) => s.toLowerCase());
    for (const prefix of EXCLUDED_MULTI_SEGMENT_PREFIXES) {
        const prefixParts = prefix.split("/");
        for (let i = 0; i <= lowered.length - prefixParts.length; i += 1) {
            if (prefixParts.every((p, idx) => lowered[i + idx] === p)) {
                return true;
            }
        }
    }

    for (let i = 0; i < segments.length - 1; i += 1) {
        if (EXCLUDED_DIRS.has(lowered[i])) {
            return true;
        }
    }

    const fileName = segments[segments.length - 1];
    if (EXCLUDED_DIRS.has(fileName.toLowerCase())) {
        return true;
    }

    return EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
};

export const isRecognizedSourceFile = (relativePosixPath) => {
    const base = path.posix.basename(relativePosixPath).toLowerCase();
    if (
        base === "dockerfile" ||
        base === "makefile" ||
        base === "procfile" ||
        base === "readme" ||
        base === "license"
    ) {
        return true;
    }

    const ext = path.posix.extname(base);
    return SOURCE_FILE_EXTENSIONS.has(ext);
};

export const scanBufferForCredentials = (buffer, relativePosixPath) => {
    if (!buffer || buffer.length === 0 || buffer.length > 1024 * 1024) {
        return;
    }

    // Skip binary files containing null bytes
    if (buffer.includes(0x00)) {
        return;
    }

    const content = buffer.toString("utf8");
    const activeToken = process.env.GITHUB_TOKEN ? process.env.GITHUB_TOKEN.trim() : "";

    if (activeToken && content.includes(activeToken)) {
        throw new ValidationError(
            `Security check failed: active GitHub token detected in "${relativePosixPath}".`,
            400,
            "CREDENTIAL_DETECTED",
            { file: relativePosixPath }
        );
    }

    for (const rule of CREDENTIAL_PATTERNS) {
        if (rule.regex.test(content)) {
            throw new ValidationError(
                `Security check failed: potential ${rule.name} detected in "${relativePosixPath}".`,
                400,
                "CREDENTIAL_DETECTED",
                { file: relativePosixPath, rule: rule.name }
            );
        }
    }
};

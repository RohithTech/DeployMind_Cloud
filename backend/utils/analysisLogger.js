import { sanitizeSensitiveText } from "./analysis.utils.js";

const getRuntimeSecrets = () => [
    process.env.GEMINI_API_KEY || "",
    process.env.GROQ_API_KEY || "",
    process.env.GITHUB_TOKEN || "",
    process.env.RENDER_API_KEY || "",
    process.env.CLOUDFLARE_API_TOKEN || ""
];

export const redactSensitiveMessage = (message) => {
    const base = sanitizeSensitiveText(String(message ?? ""), getRuntimeSecrets());
    return base
        .replace(/\bgh[pousr]_[A-Za-z0-9]{10,}\b/g, "[REDACTED_TOKEN]")
        .replace(/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, "[REDACTED_TOKEN]")
        .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_KEY]")
        .replace(/\b(?:sk_live_|sk-proj-|rnd_)[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_KEY]")
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]");
};

export const createAnalysisLogger = ({ silent = false } = {}) => {
    const entries = [];

    const record = (tag, level, rawMessage) => {
        const message = redactSensitiveMessage(rawMessage);
        const formatted = `[${tag}] ${message}`;
        const entry = {
            sequence: entries.length + 1,
            timestamp: new Date().toISOString(),
            level,
            tag,
            message,
            formatted
        };

        entries.push(entry);

        if (!silent) {
            if (level === "error") {
                console.error(formatted);
            } else if (level === "warn") {
                console.warn(formatted);
            } else {
                console.log(formatted);
            }
        }

        return entry;
    };

    return {
        info: (message) => record("INFO", "info", message),
        warn: (message) => record("WARNING", "warn", message),
        success: (message) => record("SUCCESS", "success", message),
        error: (message) => record("ERROR", "error", message),
        getLogs: () => [...entries],
        getFormattedLines: () => entries.map((item) => item.formatted)
    };
};

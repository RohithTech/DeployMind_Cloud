const DANGEROUS_COMMAND_PATTERNS = [
    /[\0\r\n]/,
    /[`]/,
    /\$\(/,
    /[;|><]/,
    /&&/,
    /\|\|/,
    /(?:^|\s)&(?:\s|$)/,
    /\brm\s+-rf\b/i,
    /\b(?:curl|wget)\b.*\|\s*(?:sh|bash|zsh)\b/i
];

const SAFE_ENV_VAR_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export const isSafeCommandString = (command, { allowEmpty = false, allowChainedAnd = false } = {}) => {
    if (command === null || command === undefined) {
        return allowEmpty;
    }

    if (typeof command !== "string") {
        return false;
    }

    const trimmed = command.trim();
    if (!trimmed) {
        return allowEmpty;
    }

    if (trimmed.length > 256) {
        return false;
    }

    for (const pattern of DANGEROUS_COMMAND_PATTERNS) {
        if (allowChainedAnd && pattern.source === "&&") {
            continue;
        }
        if (pattern.test(trimmed)) {
            return false;
        }
    }

    return true;
};

export const sanitizeRelativePath = (rawPath, { allowDot = true, allowEmpty = false } = {}) => {
    if (rawPath === null || rawPath === undefined) {
        return allowEmpty ? null : (allowDot ? "." : null);
    }

    if (typeof rawPath !== "string") {
        return null;
    }

    const trimmed = rawPath.trim().replace(/\\/g, "/");
    if (!trimmed) {
        return allowEmpty ? null : (allowDot ? "." : null);
    }

    if (trimmed.length > 256 || /[\0\r\n]/.test(trimmed)) {
        return null;
    }

    if (trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) {
        return null;
    }

    const segments = trimmed.split("/").filter(Boolean);
    if (segments.some((seg) => seg === "..")) {
        return null;
    }

    const cleaned = trimmed.replace(/^\.\/+/, "").replace(/\/+$/, "") || ".";
    if (cleaned === "." && !allowDot) {
        return null;
    }

    if (!/^[a-zA-Z0-9._/*-]+$/.test(cleaned)) {
        return null;
    }

    return cleaned;
};

export const isSafeRelativePath = (rawPath, options = {}) =>
    sanitizeRelativePath(rawPath, options) !== null;

export const sanitizeEnvironmentVariableNames = (rawVars = []) => {
    if (!Array.isArray(rawVars)) {
        return [];
    }

    const seen = new Set();
    const cleaned = [];

    for (const item of rawVars) {
        if (typeof item !== "string") {
            continue;
        }
        // Extract only key name if someone passed KEY=value
        const keyPart = item.split("=")[0].trim();
        if (SAFE_ENV_VAR_NAME_REGEX.test(keyPart) && !seen.has(keyPart)) {
            seen.add(keyPart);
            cleaned.push(keyPart);
        }
    }

    return cleaned;
};

export const validateScriptSafety = (scriptValue, scriptName) => {
    if (typeof scriptValue !== "string" || !scriptValue.trim()) {
        return { valid: false, reason: `Script '${scriptName}' is empty.` };
    }

    const trimmed = scriptValue.trim();
    if (/[\0\r\n]/.test(trimmed)) {
        return { valid: false, reason: `Script '${scriptName}' contains invalid control characters.` };
    }

    if (/(?:rm\s+-rf\s+\/|\b(?:curl|wget)\b.*\|\s*(?:sh|bash)|\beval\b|\bnc\s+-e\b)/i.test(trimmed)) {
        return { valid: false, reason: `Script '${scriptName}' contains potentially unsafe shell commands.` };
    }

    return { valid: true, reason: null };
};

export const validateDeploymentConfig = (config) => {
    const errors = [];
    const warnings = [];

    if (!config || typeof config !== "object") {
        return {
            valid: false,
            errors: ["Deployment configuration must be an object."],
            warnings
        };
    }

    const cmdConfig = config.configuration && typeof config.configuration === "object"
        ? config.configuration
        : config;

    const framework = typeof config.framework === "string" ? config.framework.trim() : "";
    if (!framework || /^unknown$/i.test(framework)) {
        errors.push("Framework could not be reliably identified.");
    }

    if (typeof config.programmingLanguage !== "string" || !config.programmingLanguage.trim()) {
        errors.push("Programming language is missing.");
    }

    const validProjectTypes = new Set(["static", "ssr", "backend", "fullstack"]);
    if (!validProjectTypes.has(config.projectType)) {
        errors.push(`Invalid projectType '${config.projectType}'.`);
    }

    if (config.rootDirectory !== undefined && config.rootDirectory !== null) {
        if (!isSafeRelativePath(config.rootDirectory, { allowDot: true })) {
            errors.push("Unsafe or invalid rootDirectory path.");
        }
    }

    if (cmdConfig.installCommand !== null && cmdConfig.installCommand !== undefined) {
        if (!isSafeCommandString(cmdConfig.installCommand, { allowEmpty: true })) {
            errors.push("Invalid or unsafe installCommand.");
        }
    }

    if (cmdConfig.buildCommand !== null && cmdConfig.buildCommand !== undefined) {
        if (!isSafeCommandString(cmdConfig.buildCommand, { allowEmpty: true })) {
            errors.push("Invalid or unsafe buildCommand.");
        }
    }

    if (cmdConfig.startCommand !== null && cmdConfig.startCommand !== undefined) {
        if (!isSafeCommandString(cmdConfig.startCommand, { allowEmpty: true })) {
            errors.push("Invalid or unsafe startCommand.");
        }
    }

    if (cmdConfig.outputDir !== null && cmdConfig.outputDir !== undefined) {
        if (!isSafeRelativePath(cmdConfig.outputDir, { allowDot: true, allowEmpty: true })) {
            errors.push("Invalid or unsafe outputDir path.");
        }
    }

    if (config.projectType === "static") {
        if (!cmdConfig.outputDir || typeof cmdConfig.outputDir !== "string") {
            errors.push("Static project requires a valid outputDir.");
        }
        if (config.requiresBuild && (!cmdConfig.buildCommand || !String(cmdConfig.buildCommand).trim())) {
            errors.push(`Framework '${framework}' requires a valid buildCommand.`);
        }
    }

    if (config.projectType === "backend" || config.projectType === "ssr") {
        if (!cmdConfig.startCommand || !String(cmdConfig.startCommand).trim()) {
            errors.push(`Project type '${config.projectType}' requires a valid startCommand.`);
        }
    }

    if (config.lockfileConflict) {
        errors.push("Conflicting package manager lockfiles detected.");
    }

    if (Array.isArray(config.warnings)) {
        warnings.push(...config.warnings);
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings
    };
};

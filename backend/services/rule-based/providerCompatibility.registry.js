/**
 * Single source of truth for hosting provider compatibility in DeployMind.
 * Strictly mirrors the deployment adapters actually implemented in:
 * - backend/controllers/cloudflare.controller.js
 * - backend/controllers/render.controller.js
 *
 * Do NOT add frameworks here unless the corresponding provider controller
 * and service adapter genuinely build and deploy them.
 */

export const PROVIDER_COMPATIBILITY_REGISTRY = Object.freeze({
    cloudflare: Object.freeze({
        id: "cloudflare",
        name: "cloudflare",
        label: "Cloudflare Pages",
        adapterImplemented: true,
        hostingType: "Static Site",
        supportedProjectTypes: Object.freeze(["static"]),
        supportedFrameworkIds: Object.freeze([
            "html-css-js",
            "vanilla-vite",
            "react-vite",
            "create-react-app",
            "vue-vite"
        ]),
        supportedFrameworks: Object.freeze([
            "HTML/CSS/JS",
            "Vanilla Vite",
            "React + Vite",
            "Create React App",
            "Vue + Vite"
        ]),
        requiresBuildForNonStatic: true,
        notes: "Supports static sites via Cloudflare Pages adapter (cloudflare.service.js)."
    }),
    render: Object.freeze({
        id: "render",
        name: "render",
        label: "Render",
        adapterImplemented: true,
        hostingType: "Static Site",
        supportedProjectTypes: Object.freeze(["static"]),
        supportedFrameworkIds: Object.freeze([
            "html-css-js",
            "react-vite",
            "create-react-app"
        ]),
        supportedFrameworks: Object.freeze([
            "HTML/CSS/JS",
            "React + Vite",
            "Create React App"
        ]),
        requiresBuildForNonStatic: true,
        notes: "Currently implements Render Static Site creation (render.service.js). Render Web Service adapter for backend/SSR is not yet implemented."
    }),
    vercel: Object.freeze({
        id: "vercel",
        name: "vercel",
        label: "Vercel",
        adapterImplemented: false,
        hostingType: null,
        supportedProjectTypes: Object.freeze([]),
        supportedFrameworkIds: Object.freeze([]),
        supportedFrameworks: Object.freeze([]),
        requiresBuildForNonStatic: false,
        notes: "Vercel deployment adapter is not yet implemented in this backend."
    })
});

export const THEORETICAL_PROVIDER_SUPPORT = Object.freeze({
    static: Object.freeze(["cloudflare", "render", "vercel"]),
    ssr: Object.freeze(["vercel", "render"]),
    backend: Object.freeze(["render"]),
    fullstack: Object.freeze(["render", "vercel"])
});

export const getSupportedFrameworkIds = (providerId) => {
    const entry = PROVIDER_COMPATIBILITY_REGISTRY[String(providerId || "").trim().toLowerCase()];
    return new Set(entry ? entry.supportedFrameworkIds : []);
};

export const getSupportedFrameworkNames = (providerId) => {
    const entry = PROVIDER_COMPATIBILITY_REGISTRY[String(providerId || "").trim().toLowerCase()];
    return new Set(entry ? entry.supportedFrameworks : []);
};

export const getUnsupportedFrameworksMessage = (providerId) => {
    const entry = PROVIDER_COMPATIBILITY_REGISTRY[String(providerId || "").trim().toLowerCase()];
    if (!entry || !entry.adapterImplemented) {
        return `Deployment adapter for "${providerId}" is not currently implemented.`;
    }
    const list = entry.supportedFrameworks.join(", ");
    return `Unsupported project type for ${entry.label}. Supported frameworks are: ${list}. Traditional backend or SSR applications are not supported yet.`;
};

export const isFrameworkSupportedByProvider = ({
    providerId,
    framework,
    projectType = null
} = {}) => {
    const entry = PROVIDER_COMPATIBILITY_REGISTRY[String(providerId || "").trim().toLowerCase()];
    if (!entry || !entry.adapterImplemented) {
        return false;
    }
    const normalizedFramework = typeof framework === "string" ? framework.trim() : "";
    if (!normalizedFramework) {
        return false;
    }
    const frameworkOk = entry.supportedFrameworks.includes(normalizedFramework);
    if (!frameworkOk) {
        return false;
    }
    if (projectType && typeof projectType === "string" && projectType.trim()) {
        return entry.supportedProjectTypes.includes(projectType.trim().toLowerCase());
    }
    return true;
};

/**
 * Evaluates authoritative compatibility metadata from stored framework & projectType.
 * Safe to attach to GET /api/projects/:id and analysis responses.
 */
export const evaluateProjectCompatibility = ({
    framework = null,
    projectType = null
} = {}) => {
    const cleanFramework =
        typeof framework === "string" && framework.trim() ? framework.trim() : null;
    const cleanProjectType =
        typeof projectType === "string" && projectType.trim()
            ? projectType.trim().toLowerCase()
            : null;

    const providerCompatibility = {};
    const supportedProviders = [];

    for (const [key, cap] of Object.entries(PROVIDER_COMPATIBILITY_REGISTRY)) {
        const typeSupported = cleanProjectType
            ? cap.supportedProjectTypes.includes(cleanProjectType)
            : true;
        const frameworkSupported = cleanFramework
            ? cap.supportedFrameworks.includes(cleanFramework)
            : false;
        const supported = Boolean(
            cap.adapterImplemented && cleanFramework && typeSupported && frameworkSupported
        );

        let reason = null;
        if (!cap.adapterImplemented) {
            reason = cap.notes;
        } else if (!cleanFramework) {
            reason = "Framework metadata is missing for this project.";
        } else if (cleanProjectType && !typeSupported) {
            reason = `${cap.label} currently supports only static sites (${cleanProjectType} is not supported yet).`;
        } else if (!frameworkSupported) {
            reason = `${cap.label} currently supports only: ${cap.supportedFrameworks.join(", ")}. "${cleanFramework}" is not supported by this adapter.`;
        }

        providerCompatibility[key] = {
            provider: key,
            label: cap.label,
            supported,
            adapterImplemented: cap.adapterImplemented,
            theoreticallyCompatible: cleanProjectType
                ? (THEORETICAL_PROVIDER_SUPPORT[cleanProjectType] || []).includes(key)
                : false,
            reason
        };

        if (supported) {
            supportedProviders.push(key);
        }
    }

    const recommendedProvider = supportedProviders.length > 0 ? supportedProviders[0] : null;
    const isRecognizedButUnsupported = Boolean(cleanFramework && supportedProviders.length === 0);

    return {
        framework: cleanFramework,
        projectType: cleanProjectType,
        supported: supportedProviders.length > 0,
        recognizedButUnsupported: isRecognizedButUnsupported,
        recommendedProvider,
        supportedProviders,
        providerCompatibility,
        message: isRecognizedButUnsupported
            ? "We recognised your project, but publishing is not available for this technology yet."
            : null
    };
};

/**
 * Reusable provider adapter contract for the production deployment worker.
 *
 * Future phases (Phase 11.3 Render, Phase 11.4 Cloudflare) will register
 * concrete implementations conforming to this interface without rewriting
 * the worker orchestration or existing synchronous provider services.
 *
 * Until adapters are registered and enabled, `isProviderExecutionReady()`
 * returns `false` and `getDeploymentProviderAdapter()` reports that async
 * provider execution is not yet implemented.
 */

export const REQUIRED_ADAPTER_METHODS = Object.freeze([
    "validateConfig",
    "prepareService",
    "startDeployment",
    "getDeploymentStatus",
    "getDeploymentLogs",
    "normalizeStatus",
    "resolveLiveUrl",
    "classifyError"
]);

export class ProviderAdapterNotImplementedError extends Error {
    constructor(provider) {
        super(
            `Asynchronous deployment adapter for provider '${provider}' is not implemented yet.`
        );
        this.name = "ProviderAdapterNotImplementedError";
        this.code = "PROVIDER_ADAPTER_NOT_IMPLEMENTED";
        this.status = 501;
        this.provider = provider;
        this.retryable = false;
    }
}

const adapterRegistry = new Map();

export const validateProviderAdapter = (adapter) => {
    if (!adapter || typeof adapter !== "object") {
        throw new Error("Provider adapter must be an object.");
    }
    const missing = REQUIRED_ADAPTER_METHODS.filter(
        (method) => typeof adapter[method] !== "function"
    );
    if (missing.length > 0) {
        throw new Error(
            `Provider adapter is missing required method(s): ${missing.join(", ")}.`
        );
    }
    return true;
};

export const registerDeploymentProviderAdapter = (provider, adapter) => {
    const key = String(provider || "").trim().toLowerCase();
    if (!["render", "cloudflare"].includes(key)) {
        throw new Error(`Unsupported deployment provider '${provider}'.`);
    }
    validateProviderAdapter(adapter);
    adapterRegistry.set(key, adapter);
};

export const getDeploymentProviderAdapter = (provider) => {
    const key = String(provider || "").trim().toLowerCase();
    return adapterRegistry.get(key) || null;
};

export const listRegisteredDeploymentAdapters = () =>
    Array.from(adapterRegistry.keys());

export const isProviderExecutionReady = () => adapterRegistry.size > 0;

export const getProviderExecutionStatus = () => ({
    render: adapterRegistry.has("render"),
    cloudflare: adapterRegistry.has("cloudflare"),
    anyReady: adapterRegistry.size > 0
});

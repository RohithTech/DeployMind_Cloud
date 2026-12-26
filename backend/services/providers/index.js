import {
    registerDeploymentProviderAdapter,
    getDeploymentProviderAdapter
} from "../deploymentProviderAdapter.js";
import { renderDeploymentAdapter } from "./render.adapter.js";
import { cloudflareDeploymentAdapter } from "./cloudflare.adapter.js";

/**
 * Shared provider adapter registration bootstrap.
 * Imported by both `server.js` and `workers/deployment.worker.js` so
 * provider readiness is reported consistently across all processes.
 */
export const registerDeploymentAdapters = () => {
    if (!getDeploymentProviderAdapter("render")) {
        registerDeploymentProviderAdapter("render", renderDeploymentAdapter);
    }
    if (!getDeploymentProviderAdapter("cloudflare")) {
        registerDeploymentProviderAdapter("cloudflare", cloudflareDeploymentAdapter);
    }
};

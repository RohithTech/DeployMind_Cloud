import { ValidationError } from "../../utils/fileValidator.js";
import {
    PROVIDER_COMPATIBILITY_REGISTRY,
    THEORETICAL_PROVIDER_SUPPORT,
    evaluateProjectCompatibility
} from "./providerCompatibility.registry.js";

export const selectCloudProviders = ({
    projectType,
    framework,
    preferredProvider = null
}) => {
    if (preferredProvider !== null && preferredProvider !== undefined && String(preferredProvider).trim() !== "") {
        const normalizedPref = String(preferredProvider).trim().toLowerCase();
        if (!PROVIDER_COMPATIBILITY_REGISTRY[normalizedPref]) {
            throw new ValidationError(
                `Unsupported deployment provider "${preferredProvider}". Known providers: cloudflare, render, vercel.`,
                400,
                "UNSUPPORTED_PROVIDER"
            );
        }
    }

    const compat = evaluateProjectCompatibility({ framework, projectType });
    const { providerCompatibility, supportedProviders } = compat;
    let recommendedProvider = compat.recommendedProvider;
    const warnings = [];

    if (preferredProvider && String(preferredProvider).trim()) {
        const normalizedPref = String(preferredProvider).trim().toLowerCase();
        if (supportedProviders.includes(normalizedPref)) {
            recommendedProvider = normalizedPref;
        } else {
            const detail = providerCompatibility[normalizedPref];
            throw new ValidationError(
                detail?.reason || `Provider "${normalizedPref}" cannot deploy this ${projectType} (${framework}) project.`,
                400,
                "UNSUPPORTED_PROVIDER",
                {
                    requestedProvider: normalizedPref,
                    supportedProviders,
                    providerCompatibility
                }
            );
        }
    }

    if (supportedProviders.length === 0) {
        warnings.push(
            "We recognised your project, but publishing is not available for this technology yet."
        );
    }

    return {
        recommendedProvider,
        supportedProviders,
        theoreticalPlatforms: THEORETICAL_PROVIDER_SUPPORT[projectType] || [],
        providerCompatibility,
        warnings
    };
};

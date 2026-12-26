import {
    getRenderConfig,
    createStaticSiteService,
    getServiceDetails,
    findStaticSiteServiceByName,
    triggerDeploy,
    getDeployStatus,
    listServiceDeploys,
    fetchRenderBuildLogs
} from "../render.service.js";
import { evaluateProjectCompatibility } from "../rule-based/providerCompatibility.registry.js";

const normalizeRepoUrl = (url) =>
    typeof url === "string"
        ? url.trim().replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase()
        : "";

const resolveRenderServiceName = (project) => {
    const existing = project?.providers?.render?.serviceName;
    if (typeof existing === "string" && existing.trim()) {
        return existing.trim();
    }
    const base = String(project?.slug || project?.name || "deploymind-site")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60);
    return base || `deploymind-${String(project?._id || "site").slice(-8)}`;
};

const isUncertainNetworkError = (error) => {
    const code = String(error?.code || "").toUpperCase();
    return (
        code === "RENDER_NETWORK_ERROR" ||
        code === "RENDER_TIMEOUT_ERROR" ||
        error?.status === 504
    );
};

export const renderDeploymentAdapter = {
    provider: "render",

    validateConfig({ project, deployment }) {
        // Throws RenderServiceError if RENDER_API_KEY / OWNER_ID / ENVIRONMENT_ID are missing.
        getRenderConfig();

        const snapshot = deployment?.buildConfigSnapshot || {};
        const framework = snapshot.detectedFramework || project?.detectedFramework || null;
        if (!framework) {
            const err = new Error("Missing detectedFramework metadata for Render deployment.");
            err.code = "MISSING_FRAMEWORK_METADATA";
            err.retryable = false;
            throw err;
        }

        const compat = evaluateProjectCompatibility({
            framework,
            projectType: snapshot.projectType || project?.projectType || null
        });
        const entry = compat?.providerCompatibility?.render;
        if (!entry?.supported || entry.adapterImplemented === false) {
            const err = new Error(
                entry?.reason || `Render does not support framework '${framework}'.`
            );
            err.code = "UNSUPPORTED_FRAMEWORK";
            err.retryable = false;
            throw err;
        }

        const repoUrl = project?.github?.repositoryUrl;
        if (!repoUrl) {
            const err = new Error("Missing GitHub repository URL for Render deployment.");
            err.code = "MISSING_GITHUB_METADATA";
            err.retryable = false;
            throw err;
        }

        const isStaticHtml = framework === "HTML/CSS/JS";
        const buildCommand = isStaticHtml ? "" : String(snapshot.buildCommand || "").trim();
        const publishPath = String(snapshot.outputDir || (isStaticHtml ? "." : "")).trim();
        const rootDir = String(snapshot.rootDirectory || "").trim();
        const branch = String(project?.github?.defaultBranch || "main").trim();

        if (!isStaticHtml && !buildCommand) {
            const err = new Error("Missing buildCommand for Render static site deployment.");
            err.code = "MISSING_BUILD_CONFIGURATION";
            err.retryable = false;
            throw err;
        }
        if (!publishPath) {
            const err = new Error("Missing outputDir/publishPath for Render deployment.");
            err.code = "MISSING_OUTPUT_DIR";
            err.retryable = false;
            throw err;
        }

        return {
            framework,
            repoUrl,
            branch,
            rootDir: rootDir === "." ? "" : rootDir,
            buildCommand,
            publishPath,
            serviceName: resolveRenderServiceName(project),
            commitSha: deployment?.commitSha || null
        };
    },

    async prepareService({ project, deployment, config }) {
        const expectedRepo = normalizeRepoUrl(config.repoUrl);

        // 1. Reuse existing linked Render service if still present and matching this repository
        const candidateServiceId =
            deployment?.providerServiceId ||
            project?.providers?.render?.serviceId ||
            null;

        if (candidateServiceId) {
            try {
                const existing = await getServiceDetails(candidateServiceId);
                if (existing.repo && normalizeRepoUrl(existing.repo) !== expectedRepo) {
                    const err = new Error(
                        "Linked Render service points to a different GitHub repository."
                    );
                    err.code = "RENDER_OWNERSHIP_MISMATCH";
                    err.retryable = false;
                    throw err;
                }
                return {
                    serviceId: existing.serviceId,
                    serviceName: existing.name || config.serviceName,
                    liveUrl: existing.liveUrl || null,
                    reused: true,
                    initialDeployId: null,
                    initialRawStatus: null
                };
            } catch (error) {
                if (error?.status !== 404) {
                    throw error;
                }
            }
        }

        // 2. Reconcile by deterministic service name before creating (prevents duplicates on retries)
        const byName = await findStaticSiteServiceByName(config.serviceName);
        if (byName) {
            if (byName.repo && normalizeRepoUrl(byName.repo) !== expectedRepo) {
                const err = new Error(
                    `Render service '${config.serviceName}' already exists for a different repository.`
                );
                err.code = "DUPLICATE_SERVICE_NAME";
                err.retryable = false;
                throw err;
            }
            return {
                serviceId: byName.serviceId,
                serviceName: byName.name || config.serviceName,
                liveUrl: byName.liveUrl || null,
                reused: true,
                initialDeployId: null,
                initialRawStatus: null
            };
        }

        // 3. Create a new Render static site service (autoDeployTrigger: "off" inside render.service.js)
        const created = await createStaticSiteService({
            name: config.serviceName,
            repoUrl: config.repoUrl,
            branch: config.branch,
            rootDir: config.rootDir,
            buildCommand: config.buildCommand,
            publishPath: config.publishPath
        });

        return {
            serviceId: created.serviceId,
            serviceName: created.name || config.serviceName,
            liveUrl: created.liveUrl || null,
            reused: false,
            initialDeployId: created.deployId || null,
            initialRawStatus: created.rawStatus || "created"
        };
    },

    async startDeployment({ serviceId, deployment, preparedService }) {
        // Re-use already-persisted deployId or initial deploy created with a new Render service
        if (deployment?.providerDeploymentId) {
            const existing = await getDeployStatus(serviceId, deployment.providerDeploymentId);
            return {
                deployId: existing.deployId,
                buildId: existing.buildId || null,
                rawStatus: existing.rawStatus,
                reused: true
            };
        }

        // If a brand-new service was just created and Render auto-started its initial deploy,
        // inspect whether that deploy matches the requested commitSha.
        if (preparedService?.initialDeployId && !preparedService.reused) {
            const initial = await getDeployStatus(serviceId, preparedService.initialDeployId);
            if (!deployment?.commitSha || !initial.commitId || initial.commitId === deployment.commitSha) {
                return {
                    deployId: initial.deployId,
                    buildId: initial.buildId || null,
                    rawStatus: initial.rawStatus,
                    reused: true
                };
            }
        }

        // Trigger explicit deploy targeting the exact requested commitSha
        try {
            const triggered = await triggerDeploy(serviceId, {
                clearCache: "do_not_clear",
                commitId: deployment?.commitSha || null
            });
            return {
                deployId: triggered.deployId,
                buildId: triggered.buildId || null,
                rawStatus: triggered.rawStatus,
                reused: false
            };
        } catch (error) {
            if (isUncertainNetworkError(error) && deployment?.commitSha) {
                // Reconcile recent deploys before giving up in case Render accepted the request
                const recent = await listServiceDeploys(serviceId, 5).catch(() => []);
                const matched = recent.find(
                    (d) => d?.commit?.id === deployment.commitSha
                );
                if (matched?.id) {
                    return {
                        deployId: matched.id,
                        buildId: matched.buildId || null,
                        rawStatus: matched.status || "created",
                        reused: true
                    };
                }
            }
            throw error;
        }
    },

    async getDeploymentStatus({ serviceId, deployId }) {
        const info = await getDeployStatus(serviceId, deployId);
        return {
            deployId: info.deployId,
            buildId: info.buildId || null,
            rawStatus: info.rawStatus,
            normalizedStatus: info.status,
            commitId: info.commitId || null,
            finishedAt: info.finishedAt || null
        };
    },

    async getDeploymentLogs({ serviceId, buildId = null, startTime = null }) {
        try {
            const response = await fetchRenderBuildLogs({
                serviceId,
                buildId,
                startTime
            });
            const entries = Array.isArray(response?.logs) ? response.logs : [];
            return {
                logsAvailable: entries.length > 0,
                nextStartTime: response?.hasMore ? response.nextStartTime || null : null,
                logs: entries.map((entry) => ({
                    level: entry?.labels?.level === "error" ? "error" : entry?.labels?.level === "warn" ? "warn" : "info",
                    message: String(entry?.message || "").trim(),
                    timestamp: entry?.timestamp ? new Date(entry.timestamp) : new Date()
                })).filter((item) => item.message.length > 0)
            };
        } catch (error) {
            if (error?.status === 400 || error?.status === 404) {
                return { logsAvailable: false, nextStartTime: null, logs: [] };
            }
            throw error;
        }
    },

    normalizeStatus(rawStatus) {
        switch (String(rawStatus || "").toLowerCase()) {
            case "created":
            case "queued":
                return "deploying";
            case "build_in_progress":
                return "building";
            case "pre_deploy_in_progress":
            case "update_in_progress":
                return "deploying";
            case "live":
                return "live";
            case "build_failed":
            case "pre_deploy_failed":
            case "update_failed":
                return "failed";
            case "canceled":
            case "deactivated":
                return "cancelled";
            default:
                return "deploying";
        }
    },

    async resolveLiveUrl({ serviceId }) {
        const details = await getServiceDetails(serviceId);
        return details?.liveUrl || null;
    },

    classifyError(error) {
        const code = String(error?.code || "RENDER_ERROR").toUpperCase();
        const uncertain = isUncertainNetworkError(error);
        return {
            errorCode: code,
            message: String(error?.message || "Render deployment failed."),
            retryable: code === "RENDER_RATE_LIMIT_EXCEEDED",
            uncertainExternalOutcome: uncertain
        };
    }
};

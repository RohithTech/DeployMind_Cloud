import {
    getCloudflareConfig,
    normalizeCloudflareProjectName,
    getPagesProject,
    ensureOrReusePagesProject,
    ensureProjectMatchesRepo,
    listPagesDeployments,
    triggerPagesDeployment,
    getPagesDeployment,
    fetchPagesDeploymentLogs
} from "../cloudflare.service.js";
import { getBranchHeadSha } from "../github.service.js";
import { evaluateProjectCompatibility } from "../rule-based/providerCompatibility.registry.js";

/**
 * Verifies that the remote GitHub branch HEAD SHA matches the requested
 * deployment commit SHA BEFORE triggering a branch-based Cloudflare Pages
 * deployment. Fails closed if the remote SHA cannot be verified or differs.
 */
export const verifyBranchHeadMatchesCommit = async ({
    repoName,
    branch = "main",
    requestedCommit,
    getBranchHeadShaFn = getBranchHeadSha
}) => {
    const cleanRequested = String(requestedCommit || "").trim().toLowerCase();
    if (!cleanRequested) {
        return { verified: true, remoteHeadSha: null };
    }

    if (!repoName || !String(repoName).trim()) {
        const err = new Error(
            "Cannot verify remote branch commit SHA: GitHub repository name is missing."
        );
        err.code = "COMMIT_VERIFICATION_FAILED";
        err.retryable = false;
        throw err;
    }

    let remoteHeadSha = null;
    try {
        remoteHeadSha = await getBranchHeadShaFn(String(repoName).trim(), branch || "main");
    } catch {
        const err = new Error(
            `Unable to verify remote GitHub branch '${branch || "main"}' HEAD commit SHA before triggering Cloudflare Pages deployment.`
        );
        err.code = "COMMIT_VERIFICATION_FAILED";
        err.retryable = false;
        throw err;
    }

    const cleanRemote =
        typeof remoteHeadSha === "string" ? remoteHeadSha.trim().toLowerCase() : "";

    if (!cleanRemote) {
        const err = new Error(
            `Remote GitHub branch '${branch || "main"}' HEAD commit SHA could not be determined.`
        );
        err.code = "COMMIT_VERIFICATION_FAILED";
        err.retryable = false;
        throw err;
    }

    if (cleanRemote !== cleanRequested) {
        const err = new Error(
            `Cloudflare Pages deploys branch '${branch || "main"}' HEAD (${cleanRemote.slice(0, 7)}), which does not match requested commit ${cleanRequested.slice(0, 7)}. Historical version deployment is not supported without changing branch HEAD.`
        );
        err.code = "COMMIT_SHA_MISMATCH";
        err.retryable = false;
        throw err;
    }

    return { verified: true, remoteHeadSha: cleanRemote };
};

const isUncertainNetworkError = (error) => {
    const code = String(error?.code || "").toUpperCase();
    return (
        code === "CLOUDFLARE_NETWORK_ERROR" ||
        code === "CLOUDFLARE_TIMEOUT_ERROR" ||
        error?.status === 504
    );
};

export const cloudflareDeploymentAdapter = {
    provider: "cloudflare",

    validateConfig({ project, deployment }) {
        // Throws CloudflareServiceError if CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN are missing.
        getCloudflareConfig();

        const snapshot = deployment?.buildConfigSnapshot || {};
        const framework = snapshot.detectedFramework || project?.detectedFramework || null;
        if (!framework) {
            const err = new Error("Missing detectedFramework metadata for Cloudflare Pages deployment.");
            err.code = "MISSING_FRAMEWORK_METADATA";
            err.retryable = false;
            throw err;
        }

        const compat = evaluateProjectCompatibility({
            framework,
            projectType: snapshot.projectType || project?.projectType || null
        });
        const entry = compat?.providerCompatibility?.cloudflare;
        if (!entry?.supported || entry.adapterImplemented === false) {
            const err = new Error(
                entry?.reason || `Cloudflare Pages does not support framework '${framework}'.`
            );
            err.code = "UNSUPPORTED_FRAMEWORK";
            err.retryable = false;
            throw err;
        }

        const repoOwner = project?.github?.owner;
        const repoName = project?.github?.name;
        const repoUrl = project?.github?.repositoryUrl;
        if (!repoOwner || !repoName || !repoUrl) {
            const err = new Error(
                "Cloudflare Pages requires github.owner, github.name, and github.repositoryUrl metadata."
            );
            err.code = "MISSING_GITHUB_METADATA";
            err.retryable = false;
            throw err;
        }

        const isStaticHtml = framework === "HTML/CSS/JS";
        const buildCommand = isStaticHtml ? "" : String(snapshot.buildCommand || "").trim();
        const outputDir = String(snapshot.outputDir || (isStaticHtml ? "." : "")).trim();
        const rootDir = String(snapshot.rootDirectory || "").trim();
        const branch = String(project?.github?.defaultBranch || "main").trim();

        if (!isStaticHtml && !buildCommand) {
            const err = new Error("Missing buildCommand for Cloudflare Pages deployment.");
            err.code = "MISSING_BUILD_CONFIGURATION";
            err.retryable = false;
            throw err;
        }
        if (!outputDir || (!isStaticHtml && outputDir === ".")) {
            const err = new Error(
                "Cloudflare Pages requires a valid non-root outputDir for this framework."
            );
            err.code = "INVALID_OUTPUT_DIR";
            err.retryable = false;
            throw err;
        }

        const preferredProjectName =
            project?.providers?.cloudflare?.projectName ||
            project?.slug ||
            project?.name;
        const cloudflareProjectName = normalizeCloudflareProjectName(preferredProjectName);

        return {
            framework,
            repoOwner,
            repoName,
            repoUrl,
            branch,
            rootDir: rootDir === "." ? "" : rootDir,
            buildCommand,
            outputDir,
            serviceName: cloudflareProjectName,
            cloudflareProjectName,
            commitSha: deployment?.commitSha || null
        };
    },

    async prepareService({ project, deployment, config }) {
        const storedName = project?.providers?.cloudflare?.projectName || null;
        const candidateName = storedName || config.cloudflareProjectName;

        // 1. If the project already has a stored Cloudflare projectName, verify account + repo ownership.
        if (storedName) {
            try {
                const existing = await getPagesProject(storedName);
                ensureProjectMatchesRepo(existing, config.repoOwner, config.repoName);
                return {
                    serviceId: existing.projectName,
                    providerProjectId: existing.projectId || existing.projectName,
                    serviceName: existing.projectName,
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

        // 2. Otherwise safely check & reuse matching repo project or create a new one.
        // Note: createPagesProject sets deployments_enabled: false & production_deployments_enabled: false
        // so GitHub pushes do NOT auto-deploy (respecting deploymentSettings.autoDeploy policy).
        const result = await ensureOrReusePagesProject({
            projectName: candidateName,
            repoOwner: config.repoOwner,
            repoName: config.repoName,
            branch: config.branch,
            buildCommand: config.buildCommand,
            outputDir: config.outputDir,
            rootDir: config.rootDir,
            allowReuse: true
        });

        const cfProject = result.project;
        return {
            serviceId: cfProject.projectName,
            providerProjectId: cfProject.projectId || cfProject.projectName,
            serviceName: cfProject.projectName,
            liveUrl: cfProject.liveUrl || null,
            reused: Boolean(result.reused),
            initialDeployId: cfProject.latestDeployment?.deployId || null,
            initialRawStatus: cfProject.latestDeployment?.rawStatus || null
        };
    },

    async startDeployment({ serviceId, deployment, config }) {
        const requestedCommit = deployment?.commitSha || null;
        const branch = config?.branch || "main";

        // 1. Reuse already-persisted Cloudflare deployment ID if present.
        if (deployment?.providerDeploymentId) {
            const existing = await getPagesDeployment(serviceId, deployment.providerDeploymentId);
            if (
                requestedCommit &&
                existing.commitHash &&
                existing.commitHash.trim().toLowerCase() !== requestedCommit.trim().toLowerCase()
            ) {
                const err = new Error(
                    `Existing Cloudflare deployment ${existing.deployId} points to commit ${existing.commitHash.slice(0, 7)}, not requested commit ${requestedCommit.slice(0, 7)}.`
                );
                err.code = "COMMIT_SHA_MISMATCH";
                err.retryable = false;
                throw err;
            }
            return {
                deployId: existing.deployId,
                buildId: null,
                rawStatus: existing.rawStatus,
                reused: true,
                commitHash: existing.commitHash || null
            };
        }

        // 2. Check recent deployments for an exact commit match before triggering a new build.
        if (requestedCommit) {
            const recent = await listPagesDeployments(serviceId, { perPage: 5 }).catch(() => []);
            const matching = recent.find(
                (dep) =>
                    dep.commitHash &&
                    dep.commitHash.trim().toLowerCase() === requestedCommit.trim().toLowerCase()
            );
            if (matching?.deployId) {
                return {
                    deployId: matching.deployId,
                    buildId: null,
                    rawStatus: matching.rawStatus,
                    reused: true,
                    commitHash: matching.commitHash
                };
            }
        }

        // 3. Pre-trigger verification: confirm remote GitHub branch HEAD matches requestedCommit
        // so Cloudflare Pages never silently deploys a different commit.
        if (requestedCommit) {
            await verifyBranchHeadMatchesCommit({
                repoName: config?.repoName,
                branch,
                requestedCommit
            });
        }

        // 4. Trigger Cloudflare Pages deployment on the configured branch.
        try {
            const triggered = await triggerPagesDeployment(serviceId, { branch });
            if (
                requestedCommit &&
                triggered.commitHash &&
                triggered.commitHash !== requestedCommit
            ) {
                const err = new Error(
                    `Cloudflare deployed commit ${triggered.commitHash.slice(0, 7)} instead of requested commit ${requestedCommit.slice(0, 7)}.`
                );
                err.code = "COMMIT_SHA_MISMATCH";
                err.retryable = false;
                throw err;
            }
            return {
                deployId: triggered.deployId,
                buildId: null,
                rawStatus: triggered.rawStatus,
                reused: false,
                commitHash: triggered.commitHash || null
            };
        } catch (error) {
            if (isUncertainNetworkError(error) && requestedCommit) {
                const recent = await listPagesDeployments(serviceId, { perPage: 5 }).catch(() => []);
                const matched = recent.find(
                    (dep) => dep.commitHash && dep.commitHash === requestedCommit
                );
                if (matched?.deployId) {
                    return {
                        deployId: matched.deployId,
                        buildId: null,
                        rawStatus: matched.rawStatus,
                        reused: true,
                        commitHash: matched.commitHash
                    };
                }
            }
            throw error;
        }
    },

    async getDeploymentStatus({ serviceId, deployId }) {
        const info = await getPagesDeployment(serviceId, deployId);
        return {
            deployId: info.deployId,
            buildId: null,
            rawStatus: info.rawStatus,
            normalizedStatus: info.status,
            commitId: info.commitHash || null,
            finishedAt: info.modifiedOn || null
        };
    },

    async getDeploymentLogs({ serviceId, deployId }) {
        const result = await fetchPagesDeploymentLogs(serviceId, deployId);
        return {
            logsAvailable: Boolean(result?.logsAvailable),
            nextStartTime: null,
            logs: Array.isArray(result?.logs)
                ? result.logs
                      .map((entry) => ({
                          level: entry.level === "error" ? "error" : entry.level === "warn" ? "warn" : "info",
                          message: String(entry.message || "").trim(),
                          timestamp: entry.timestamp ? new Date(entry.timestamp) : new Date()
                      }))
                      .filter((item) => item.message.length > 0)
                : []
        };
    },

    normalizeStatus(rawStatus) {
        const raw = String(rawStatus || "").toLowerCase();
        if (raw === "skipped") return "cancelled";

        const [stageName, stageStatus] = raw.split(":");
        if (stageStatus === "failure") return "failed";
        if (stageStatus === "canceled") return "cancelled";
        if (stageName === "deploy" && stageStatus === "success") return "live";
        if (stageName === "build") return "building";
        if (stageName === "deploy") return "deploying";
        return "deploying";
    },

    async resolveLiveUrl({ serviceId }) {
        const details = await getPagesProject(serviceId);
        return details?.liveUrl || null;
    },

    classifyError(error) {
        const code = String(error?.code || "CLOUDFLARE_ERROR").toUpperCase();
        return {
            errorCode: code,
            message: String(error?.message || "Cloudflare Pages deployment failed."),
            retryable: code === "CLOUDFLARE_RATE_LIMIT_EXCEEDED",
            uncertainExternalOutcome: isUncertainNetworkError(error)
        };
    }
};

import crypto from "node:crypto";
import fs from "node:fs";

const GITHUB_API = "https://api.github.com";
const GITHUB_API_VERSION = "2026-03-10";
const REQUEST_TIMEOUT_MS =
    Number(process.env.GITHUB_API_TIMEOUT_MS) > 0
        ? Number(process.env.GITHUB_API_TIMEOUT_MS)
        : 30000;
const TRANSFER_TIMEOUT_MS =
    Number(process.env.GITHUB_TRANSFER_TIMEOUT_MS) > 0
        ? Number(process.env.GITHUB_TRANSFER_TIMEOUT_MS)
        : 180000;
const BLOB_CONCURRENCY =
    Number(process.env.GITHUB_BLOB_CONCURRENCY) > 0
        ? Math.min(Number(process.env.GITHUB_BLOB_CONCURRENCY), 10)
        : 4;
const RETRY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const logGitHubUploadStage = (stage, data = {}) => {
    console.log("[GitHubUpload]", JSON.stringify({ stage, ...data }));
};

export class GitHubServiceError extends Error {
    constructor(message, status = 500, code = "GITHUB_ERROR", details = undefined) {
        super(message);
        this.name = "GitHubServiceError";
        this.status = status;
        this.code = code;
        if (details !== undefined) {
            this.details = details;
        }
    }
}

const getGitHubConfig = () => {
    const token = process.env.GITHUB_TOKEN ? process.env.GITHUB_TOKEN.trim() : "";
    const org = process.env.GITHUB_ORG ? process.env.GITHUB_ORG.trim() : "";

    if (!token || !org) {
        throw new GitHubServiceError(
            "Missing GitHub configuration (GITHUB_TOKEN or GITHUB_ORG).",
            500,
            "MISSING_CONFIGURATION"
        );
    }

    return { token, org };
};

const parseRateLimit = (headers) => {
    const limit = headers.get("x-ratelimit-limit");
    const remaining = headers.get("x-ratelimit-remaining");
    const resetEpoch = headers.get("x-ratelimit-reset");

    return {
        limit: limit !== null ? Number(limit) : null,
        remaining: remaining !== null ? Number(remaining) : null,
        resetAt: resetEpoch ? new Date(Number(resetEpoch) * 1000).toISOString() : null
    };
};

const classifyGitHubError = (status, data, headers) => {
    const rawMessage = (data && data.message) || "GitHub API request failed";
    const rateLimit = parseRateLimit(headers);

    if (status === 401) {
        return new GitHubServiceError(
            "GitHub authentication failed: invalid or expired personal access token.",
            401,
            "INVALID_TOKEN"
        );
    }

    const isRateLimited =
        status === 429 ||
        (status === 403 &&
            (rateLimit.remaining === 0 || /rate limit/i.test(rawMessage)));

    if (isRateLimited) {
        return new GitHubServiceError(
            "GitHub API rate limit exceeded. Please retry after reset.",
            429,
            "RATE_LIMIT_EXCEEDED",
            { resetAt: rateLimit.resetAt }
        );
    }

    if (status === 403) {
        return new GitHubServiceError(
            `Insufficient GitHub permissions: ${rawMessage}`,
            403,
            "INSUFFICIENT_PERMISSIONS"
        );
    }

    if (status === 404) {
        return new GitHubServiceError(
            `GitHub resource not found or inaccessible: ${rawMessage}`,
            404,
            "NOT_FOUND"
        );
    }

    if (status === 422) {
        const validationMessages = Array.isArray(data && data.errors)
            ? data.errors.map((err) => err.message || err.code).filter(Boolean)
            : [];
        const combined = validationMessages.length > 0
            ? `${rawMessage}: ${validationMessages.join("; ")}`
            : rawMessage;
        const isDuplicate = /already exists/i.test(combined);

        return new GitHubServiceError(
            combined,
            isDuplicate ? 409 : 422,
            isDuplicate ? "DUPLICATE_REPOSITORY" : "VALIDATION_ERROR"
        );
    }

    return new GitHubServiceError(rawMessage, status, "GITHUB_API_ERROR");
};

const githubRequestWithMeta = async (
    endpoint,
    method = "GET",
    body = undefined,
    { timeoutMs = REQUEST_TIMEOUT_MS } = {}
) => {
    const { token } = getGitHubConfig();

    let response;
    try {
        response = await fetch(`${GITHUB_API}${endpoint}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "Content-Type": "application/json",
                "User-Agent": "DeployMind-Backend",
                "X-GitHub-Api-Version": GITHUB_API_VERSION
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeoutMs)
        });
    } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
            throw new GitHubServiceError(
                "GitHub API request timed out.",
                504,
                "TIMEOUT_ERROR",
                { timeoutMs, endpoint: endpoint.split("?")[0] }
            );
        }

        const causeCode = err && err.cause && err.cause.code ? ` (${err.cause.code})` : "";
        throw new GitHubServiceError(
            `Network error communicating with GitHub API${causeCode}.`,
            503,
            "NETWORK_ERROR"
        );
    }

    const rawText = await response.text();
    let data = null;
    if (rawText) {
        try {
            data = JSON.parse(rawText);
        } catch {
            data = { message: rawText };
        }
    }

    if (!response.ok) {
        throw classifyGitHubError(response.status, data, response.headers);
    }

    return {
        data,
        status: response.status,
        headers: response.headers
    };
};

const githubRequest = async (endpoint, method = "GET", body = undefined) => {
    const { data } = await githubRequestWithMeta(endpoint, method, body);
    return data;
};

const formatRepository = (repo, org) => ({
    repositoryId: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    owner: repo.owner ? repo.owner.login : org,
    url: repo.html_url,
    cloneUrl: repo.clone_url,
    defaultBranch: repo.default_branch,
    private: Boolean(repo.private),
    visibility: repo.visibility || (repo.private ? "private" : "public"),
    description: repo.description || null,
    permissions: repo.permissions || null,
    createdAt: repo.created_at,
    updatedAt: repo.updated_at
});

const buildRepoActionResult = (repo, org, { message, creationStatus, created }) => ({
    success: true,
    message,
    creationStatus,
    created,
    ...formatRepository(repo, org),
    repositoryName: repo.name,
    repositoryUrl: repo.html_url
});

// Test GitHub Connection
export const testConnection = async () => {
    const { org } = getGitHubConfig();

    const { data: user, headers: userHeaders } = await githubRequestWithMeta("/user");
    const { data: organization } = await githubRequestWithMeta(
        `/orgs/${encodeURIComponent(org)}`
    );

    let projectsRepository;
    try {
        const projectsRepo = await githubRequest(
            `/repos/${encodeURIComponent(org)}/projects`
        );
        projectsRepository = {
            accessible: true,
            ...formatRepository(projectsRepo, org)
        };
    } catch (error) {
        projectsRepository = {
            accessible: false,
            status: error.status || 500,
            code: error.code || "GITHUB_ERROR",
            message: error.message
        };
    }

    const oauthScopesHeader = userHeaders.get("x-oauth-scopes");
    const scopes = oauthScopesHeader
        ? oauthScopesHeader.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
    const tokenType = oauthScopesHeader !== null ? "classic" : "fine-grained";

    const permissions = tokenType === "classic"
        ? {
            tokenType,
            scopes,
            canCreatePrivateRepos: scopes.includes("repo"),
            canCreatePublicRepos: scopes.includes("repo") || scopes.includes("public_repo")
        }
        : {
            tokenType,
            scopes: [],
            projectsRepoAdmin: Boolean(
                projectsRepository.accessible &&
                projectsRepository.permissions &&
                projectsRepository.permissions.admin
            ),
            note: "Fine-grained PATs do not expose organization repository creation scopes in response headers; creation permission is verified by GitHub on repository creation."
        };

    return {
        success: true,
        message: "GitHub authentication successful",
        authenticatedUser: user.login,
        organization: organization.login,
        organizationName: organization.name || organization.login,
        organizationUrl: organization.html_url,
        projectsRepository,
        permissions,
        rateLimit: parseRateLimit(userHeaders)
    };
};

// List Organization Repositories
export const listRepositories = async () => {
    const { org } = getGitHubConfig();
    const allRepos = [];
    const maxPages = 50;

    for (let page = 1; page <= maxPages; page += 1) {
        const { data, headers } = await githubRequestWithMeta(
            `/orgs/${encodeURIComponent(org)}/repos?per_page=100&type=all&sort=updated&page=${page}`
        );

        if (!Array.isArray(data) || data.length === 0) {
            break;
        }

        allRepos.push(...data);

        const linkHeader = headers.get("link") || "";
        if (!linkHeader.includes('rel="next"') && data.length < 100) {
            break;
        }
    }

    return {
        success: true,
        organization: org,
        count: allRepos.length,
        repositories: allRepos.map((repo) => formatRepository(repo, org))
    };
};

// Get Single Repository Details
export const getRepository = async (repoName) => {
    const { org } = getGitHubConfig();
    const repo = await githubRequest(
        `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repoName)}`
    );

    return {
        success: true,
        ...formatRepository(repo, org)
    };
};

// Get Current Branch HEAD Commit SHA (read-only verification helper)
export const getBranchHeadSha = async (repoName, branch = "main") => {
    const { org } = getGitHubConfig();
    const ref = await getBranchRefWithRetry(org, repoName, branch || "main");
    return ref && ref.object && typeof ref.object.sha === "string"
        ? ref.object.sha
        : null;
};

// Create Repository (Idempotent for /api/github/create-repo; supports visibility)
export const createRepository = async (name, options = {}) => {
    const { org } = getGitHubConfig();
    const { visibility, private: explicitPrivate } = options;
    const isPrivate = explicitPrivate !== undefined
        ? Boolean(explicitPrivate)
        : visibility !== undefined
            ? visibility !== "public"
            : false;

    try {
        const existingRepo = await githubRequest(
            `/repos/${encodeURIComponent(org)}/${encodeURIComponent(name)}`
        );

        return buildRepoActionResult(existingRepo, org, {
            message: "Repository already exists",
            creationStatus: "already_exists",
            created: false
        });
    } catch (error) {
        if (error.status !== 404) {
            throw error;
        }
    }

    try {
        const repo = await githubRequest(
            `/orgs/${encodeURIComponent(org)}/repos`,
            "POST",
            {
                name,
                description: "Automatically created by DeployMind",
                private: isPrivate,
                auto_init: true
            }
        );

        return buildRepoActionResult(repo, org, {
            message: "Repository created successfully",
            creationStatus: "created",
            created: true
        });
    } catch (error) {
        // Handle race condition if the repository was created between check and POST
        if (error.code === "DUPLICATE_REPOSITORY") {
            const existingRepo = await githubRequest(
                `/repos/${encodeURIComponent(org)}/${encodeURIComponent(name)}`
            );

            return buildRepoActionResult(existingRepo, org, {
                message: "Repository already exists",
                creationStatus: "already_exists",
                created: false
            });
        }

        throw error;
    }
};

const getRetrySigningKey = () => {
    const { token } = getGitHubConfig();
    return crypto.createHash("sha256").update(`deploymind-retry:${token}`).digest();
};

export const createRetryToken = (payload) => {
    const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const signature = crypto
        .createHmac("sha256", getRetrySigningKey())
        .update(encodedPayload)
        .digest("base64url");
    return `${encodedPayload}.${signature}`;
};

export const verifyRetryToken = (retryToken, expectedName) => {
    if (typeof retryToken !== "string" || !retryToken.includes(".")) {
        throw new GitHubServiceError(
            "Invalid retry token format.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }

    const [encodedPayload, providedSignature] = retryToken.split(".");
    if (!encodedPayload || !providedSignature) {
        throw new GitHubServiceError(
            "Invalid retry token format.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }

    const expectedSignature = crypto
        .createHmac("sha256", getRetrySigningKey())
        .update(encodedPayload)
        .digest("base64url");

    const sigBufferA = Buffer.from(providedSignature, "utf8");
    const sigBufferB = Buffer.from(expectedSignature, "utf8");
    if (
        sigBufferA.length !== sigBufferB.length ||
        !crypto.timingSafeEqual(sigBufferA, sigBufferB)
    ) {
        throw new GitHubServiceError(
            "Retry token verification failed: repository ownership could not be verified.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }

    let payload;
    try {
        payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    } catch {
        throw new GitHubServiceError(
            "Invalid retry token payload.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }

    const { org } = getGitHubConfig();
    if (
        !payload ||
        payload.org !== org ||
        payload.name !== expectedName ||
        !payload.repositoryId ||
        !payload.issuedAt ||
        Date.now() - payload.issuedAt > RETRY_TOKEN_TTL_MS
    ) {
        throw new GitHubServiceError(
            "Retry token is expired or does not match the requested repository.",
            403,
            "INVALID_RETRY_TOKEN"
        );
    }

    return payload;
};

// Create a brand-new repo for project upload (rejects unrelated existing repos; supports controlled retry)
export const prepareRepositoryForUpload = async (
    name,
    visibility = "private",
    retryToken = null,
    { expectedRepositoryId = null } = {}
) => {
    const { org } = getGitHubConfig();

    if (retryToken || expectedRepositoryId) {
        let verifiedRepoId = expectedRepositoryId;
        if (retryToken) {
            const retryPayload = verifyRetryToken(retryToken, name);
            verifiedRepoId = retryPayload.repositoryId;
        }
        let existingRepo;
        try {
            existingRepo = await githubRequest(
                `/repos/${encodeURIComponent(org)}/${encodeURIComponent(name)}`
            );
        } catch (error) {
            if (error.status === 404) {
                throw new GitHubServiceError(
                    `Repository "${name}" from original upload operation no longer exists.`,
                    404,
                    "RETRY_REPOSITORY_NOT_FOUND"
                );
            }
            throw error;
        }

        if (verifiedRepoId && existingRepo.id !== verifiedRepoId) {
            throw new GitHubServiceError(
                "Existing repository does not match the original upload operation.",
                403,
                "RETRY_OWNERSHIP_MISMATCH"
            );
        }

        return buildRepoActionResult(existingRepo, org, {
            message: "Reusing repository from previous upload operation",
            creationStatus: "reused",
            created: false
        });
    }

    // Reject existing repositories when not performing a verified retry
    let existingRepo = null;
    try {
        existingRepo = await githubRequest(
            `/repos/${encodeURIComponent(org)}/${encodeURIComponent(name)}`
        );
    } catch (error) {
        if (error.status !== 404) {
            throw error;
        }
    }

    if (existingRepo) {
        throw new GitHubServiceError(
            `Repository "${name}" already exists in organization "${org}". Existing repositories cannot be overwritten.`,
            409,
            "REPOSITORY_ALREADY_EXISTS",
            {
                existingRepositoryId: existingRepo.id,
                existingRepositoryUrl: existingRepo.html_url
            }
        );
    }

    const isPrivate = visibility !== "public";
    const repo = await githubRequest(
        `/orgs/${encodeURIComponent(org)}/repos`,
        "POST",
        {
            name,
            description: "Automatically created by DeployMind",
            private: isPrivate,
            auto_init: true
        }
    );

    return buildRepoActionResult(repo, org, {
        message: "Repository created successfully",
        creationStatus: "created",
        created: true
    });
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getBranchRefWithRetry = async (org, repoName, branch) => {
    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName);
    const encodedBranch = encodeURIComponent(branch);

    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            return await githubRequest(
                `/repos/${encodedOrg}/${encodedRepo}/git/ref/heads/${encodedBranch}`
            );
        } catch (error) {
            // GitHub may return 409 (empty) or 404 briefly right after auto_init creation
            if ((error.status === 409 || error.status === 404) && attempt < 2) {
                await sleep(500);
                continue;
            }
            throw error;
        }
    }

    return null;
};

const isRetryableBlobError = (error) => {
    const code = error?.code || "";
    const status = error?.status || 0;
    return (
        code === "TIMEOUT_ERROR" ||
        code === "NETWORK_ERROR" ||
        status === 429 ||
        status === 502 ||
        status === 503 ||
        status === 504
    );
};

const getFileByteSize = (file) => {
    if (typeof file?.size === "number" && Number.isFinite(file.size) && file.size >= 0) {
        return file.size;
    }
    if (Buffer.isBuffer(file?.content)) {
        return file.content.length;
    }
    if (typeof file?.content === "string") {
        return Buffer.byteLength(file.content);
    }
    if (typeof file?.fullPath === "string" && file.fullPath) {
        try {
            return fs.statSync(file.fullPath).size;
        } catch {
            return 0;
        }
    }
    return 0;
};

const isGitSha1 = (value) =>
    typeof value === "string" && /^[a-f0-9]{40}$/i.test(value.trim());

const computeContentDigest = (buffer) =>
    crypto.createHash("sha256").update(buffer).digest("hex");

const readFileContentBuffer = async (file) => {
    if (!file || typeof file !== "object") {
        throw new GitHubServiceError(
            "Invalid file entry supplied for GitHub upload.",
            400,
            "INVALID_UPLOAD_FILE"
        );
    }

    if (Buffer.isBuffer(file.content)) {
        return file.content;
    }

    if (typeof file.content === "string") {
        return Buffer.from(file.content);
    }

    if (typeof file.fullPath === "string" && file.fullPath.trim()) {
        const fileLabel = file.relativePath || file.fullPath;
        let stat;
        try {
            stat = await fs.promises.stat(file.fullPath);
        } catch (error) {
            throw new GitHubServiceError(
                `Source file "${fileLabel}" is missing or inaccessible (${error?.code || "READ_ERROR"}).`,
                400,
                "SOURCE_FILE_UNAVAILABLE"
            );
        }
        if (!stat.isFile()) {
            throw new GitHubServiceError(
                `Source path "${fileLabel}" is not a regular file.`,
                400,
                "INVALID_UPLOAD_FILE"
            );
        }
        try {
            return await fs.promises.readFile(file.fullPath);
        } catch (error) {
            throw new GitHubServiceError(
                `Failed to read source file "${fileLabel}" (${error?.code || "READ_ERROR"}).`,
                500,
                "SOURCE_FILE_READ_FAILED"
            );
        }
    }

    throw new GitHubServiceError(
        `Source file "${file.relativePath || "unknown"}" is missing both buffered content and a valid fullPath.`,
        400,
        "INVALID_UPLOAD_FILE"
    );
};

const createSingleBlobWithRetry = async (
    encodedOrg,
    encodedRepo,
    file,
    maxAttempts = 3,
    preloadedContent = null
) => {
    const rawContent = preloadedContent !== null
        ? preloadedContent
        : await readFileContentBuffer(file);
    const encodedContent = rawContent.toString("base64");
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            return await githubRequestWithMeta(
                `/repos/${encodedOrg}/${encodedRepo}/git/blobs`,
                "POST",
                {
                    content: encodedContent,
                    encoding: "base64"
                },
                { timeoutMs: TRANSFER_TIMEOUT_MS }
            ).then((r) => r.data);
        } catch (error) {
            if (attempt < maxAttempts && isRetryableBlobError(error)) {
                const resetAtMs =
                    error?.details?.resetAt
                        ? Date.parse(error.details.resetAt)
                        : NaN;
                const resetBackoffMs =
                    Number.isFinite(resetAtMs)
                        ? Math.max(0, resetAtMs - Date.now())
                        : 0;
                const backoffMs =
                    error?.status === 429
                        ? Math.min(30000, resetBackoffMs || 5000)
                        : Math.min(8000, 1000 * 2 ** (attempt - 1));
                logGitHubUploadStage("BLOB_RETRY", {
                    file: file.relativePath,
                    attempt,
                    status: error?.status || null,
                    code: error?.code || null,
                    backoffMs
                });
                await sleep(backoffMs);
                continue;
            }
            throw error;
        }
    }
};

const verifyTreeIntegrity = ({ files, treeItems, expectedByPath = null }) => {
    if (!Array.isArray(files) || !Array.isArray(treeItems)) {
        throw new GitHubServiceError(
            "Repository tree integrity check received invalid input.",
            500,
            "CONTENT_INTEGRITY_ERROR"
        );
    }

    if (treeItems.length !== files.length) {
        throw new GitHubServiceError(
            `Repository tree entry count mismatch: expected ${files.length}, got ${treeItems.length}.`,
            502,
            "CONTENT_INTEGRITY_ERROR"
        );
    }

    const expectedPaths = new Set(files.map((f) => f.relativePath || f.path));
    const seenPaths = new Set();
    const digestByGitSha = new Map();

    for (const item of treeItems) {
        if (!item || !item.path || !item.sha) {
            throw new GitHubServiceError(
                "Repository tree contains an entry missing path or blob SHA.",
                502,
                "CONTENT_INTEGRITY_ERROR"
            );
        }
        if (seenPaths.has(item.path)) {
            throw new GitHubServiceError(
                `Duplicate path "${item.path}" detected in Git tree.`,
                502,
                "CONTENT_INTEGRITY_ERROR"
            );
        }
        if (!expectedPaths.has(item.path)) {
            throw new GitHubServiceError(
                `Unexpected path "${item.path}" detected in Git tree.`,
                502,
                "CONTENT_INTEGRITY_ERROR"
            );
        }
        seenPaths.add(item.path);

        if (expectedByPath && expectedByPath.has(item.path)) {
            const expected = expectedByPath.get(item.path);
            if (expected.blobSha && item.sha !== expected.blobSha) {
                throw new GitHubServiceError(
                    `Git tree entry "${item.path}" does not reference the expected blob SHA.`,
                    502,
                    "BLOB_CONTENT_INTEGRITY_MISMATCH"
                );
            }
            if (expected.digest && isGitSha1(item.sha)) {
                const lowerSha = item.sha.toLowerCase();
                if (digestByGitSha.has(lowerSha) && digestByGitSha.get(lowerSha) !== expected.digest) {
                    throw new GitHubServiceError(
                        `Unexpected blob SHA collision detected for "${item.path}".`,
                        502,
                        "BLOB_COLLISION_DETECTED"
                    );
                }
                digestByGitSha.set(lowerSha, expected.digest);
            }
        }
    }
};

const createBlobsInBatches = async (
    org,
    repoName,
    files,
    batchSize = BLOB_CONCURRENCY,
    onProgress = null,
    operationId = null
) => {
    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName);
    const treeItems = [];
    const total = files.length;
    const blobShaByDigest = new Map();
    const digestByGitSha = new Map();
    const expectedByPath = new Map();
    let completedFiles = 0;
    let completedBytes = 0;
    const totalBytes = files.reduce(
        (sum, file) => sum + getFileByteSize(file),
        0
    );

    for (let i = 0; i < total; i += batchSize) {
        const batch = files.slice(i, i + batchSize);
        const batchResults = await Promise.all(
            batch.map(async (file) => {
                if (!file || typeof file.relativePath !== "string" || !file.relativePath.trim()) {
                    throw new GitHubServiceError(
                        "Invalid upload entry: missing relativePath.",
                        400,
                        "INVALID_UPLOAD_FILE"
                    );
                }

                // Read actual file bytes once per entry and reuse the same Buffer
                // for content hashing, integrity validation, and blob upload.
                const rawContent = await readFileContentBuffer(file);
                const contentBytes = rawContent.length;
                const digest = computeContentDigest(rawContent);
                const expectedGitSha = computeGitBlobSha(rawContent);

                let blobSha = null;
                if (blobShaByDigest.has(digest)) {
                    blobSha = blobShaByDigest.get(digest);
                } else {
                    const blob = await createSingleBlobWithRetry(
                        encodedOrg,
                        encodedRepo,
                        file,
                        3,
                        rawContent
                    );
                    blobSha = blob?.sha;
                    if (!blobSha || typeof blobSha !== "string") {
                        throw new GitHubServiceError(
                            `GitHub did not return a blob SHA for "${file.relativePath}".`,
                            502,
                            "GITHUB_BLOB_UPLOAD_FAILED"
                        );
                    }

                    // For real 40-char Git SHA-1 responses, enforce exact byte-level
                    // identity and reject any unexpected SHA collision across distinct contents.
                    if (isGitSha1(blobSha)) {
                        const normalizedSha = blobSha.toLowerCase();
                        if (normalizedSha !== expectedGitSha.toLowerCase()) {
                            throw new GitHubServiceError(
                                `Uploaded blob integrity mismatch for "${file.relativePath}".`,
                                502,
                                "BLOB_CONTENT_INTEGRITY_MISMATCH",
                                {
                                    file: file.relativePath,
                                    expectedBlobSha: expectedGitSha,
                                    actualBlobSha: blobSha
                                }
                            );
                        }
                        if (
                            digestByGitSha.has(normalizedSha) &&
                            digestByGitSha.get(normalizedSha) !== digest
                        ) {
                            throw new GitHubServiceError(
                                `Unexpected blob SHA reuse detected across different file contents for "${file.relativePath}".`,
                                502,
                                "BLOB_COLLISION_DETECTED"
                            );
                        }
                        digestByGitSha.set(normalizedSha, digest);
                    }

                    blobShaByDigest.set(digest, blobSha);
                }

                expectedByPath.set(file.relativePath, { blobSha, digest, size: contentBytes });
                completedFiles += 1;
                completedBytes += contentBytes;
                if (typeof onProgress === "function") {
                    onProgress({
                        operationId,
                        stage: "transfer",
                        completedFiles,
                        totalFiles: total,
                        completedBytes,
                        totalBytes: Math.max(totalBytes, completedBytes)
                    });
                }

                return {
                    path: file.relativePath,
                    mode: "100644",
                    type: "blob",
                    sha: blobSha
                };
            })
        );
        treeItems.push(...batchResults);
        if (treeItems.length === total || treeItems.length % 50 === 0) {
            logGitHubUploadStage("TRANSFER_PROGRESS", {
                uploaded: treeItems.length,
                total
            });
        }
    }

    verifyTreeIntegrity({ files, treeItems, expectedByPath });

    return treeItems;
};

// Upload extracted files to a GitHub repository in a single commit via Git Data API
export const uploadFilesToRepository = async (
    repoName,
    files,
    defaultBranch = "main",
    commitMessage = "Initial project upload via DeployMind",
    options = {}
) => {
    const { org } = getGitHubConfig();
    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName);
    const branch = defaultBranch || "main";
    const startTs = Date.now();
    const totalBytes = files.reduce((sum, f) => sum + getFileByteSize(f), 0);
    const largestFileBytes = files.reduce((max, f) => Math.max(max, getFileByteSize(f)), 0);

    logGitHubUploadStage("START", {
        repoName,
        branch,
        operationId: options.operationId || null
    });
    logGitHubUploadStage("FILE_COUNT", { count: files.length });
    logGitHubUploadStage("TOTAL_SOURCE_BYTES", { bytes: totalBytes });
    logGitHubUploadStage("LARGEST_FILE_BYTES", { bytes: largestFileBytes });

    let parentCommitSha = null;
    let baseTreeSha = null;
    let remainingFiles = files;

    try {
        const branchRef = await getBranchRefWithRetry(org, repoName, branch);
        parentCommitSha = branchRef.object.sha;

        const parentCommit = await githubRequest(
            `/repos/${encodedOrg}/${encodedRepo}/git/commits/${parentCommitSha}`
        );
        baseTreeSha = parentCommit.tree.sha;
    } catch (error) {
        // Handle truly empty repository (no commits/refs yet) via Contents API bootstrap
        if (error.status === 409 || error.status === 404) {
            const [firstFile, ...restFiles] = files;
            const encodedFirstPath = firstFile.relativePath
                .split("/")
                .map((segment) => encodeURIComponent(segment))
                .join("/");

            const firstContent = await readFileContentBuffer(firstFile);
            const initResult = await githubRequest(
                `/repos/${encodedOrg}/${encodedRepo}/contents/${encodedFirstPath}`,
                "PUT",
                {
                    message: commitMessage,
                    content: firstContent.toString("base64"),
                    branch
                }
            );

            if (restFiles.length === 0) {
                return {
                    commitSha: initResult.commit.sha,
                    branch,
                    uploadedFilesCount: 1,
                    uploadedFiles: [firstFile.relativePath]
                };
            }

            parentCommitSha = initResult.commit.sha;
            baseTreeSha = initResult.commit.tree.sha;
            remainingFiles = restFiles;
        } else {
            throw error;
        }
    }

    const treeItems = await createBlobsInBatches(
        org,
        repoName,
        remainingFiles,
        BLOB_CONCURRENCY,
        options.onProgress || null,
        options.operationId || null
    );

    const newTree = await githubRequestWithMeta(
        `/repos/${encodedOrg}/${encodedRepo}/git/trees`,
        "POST",
        {
            base_tree: baseTreeSha,
            tree: treeItems
        },
        { timeoutMs: TRANSFER_TIMEOUT_MS }
    ).then((r) => r.data);
    logGitHubUploadStage("TREE_CREATED", { repoName, treeSha: newTree.sha });

    const newCommit = await githubRequestWithMeta(
        `/repos/${encodedOrg}/${encodedRepo}/git/commits`,
        "POST",
        {
            message: commitMessage,
            tree: newTree.sha,
            parents: [parentCommitSha]
        },
        { timeoutMs: TRANSFER_TIMEOUT_MS }
    ).then((r) => r.data);
    logGitHubUploadStage("COMMIT_CREATED", { repoName, commitSha: newCommit.sha });

    await githubRequestWithMeta(
        `/repos/${encodedOrg}/${encodedRepo}/git/refs/heads/${encodeURIComponent(branch)}`,
        "PATCH",
        {
            sha: newCommit.sha,
            force: false
        },
        { timeoutMs: REQUEST_TIMEOUT_MS }
    );
    logGitHubUploadStage("COMPLETE", {
        repoName,
        commitSha: newCommit.sha,
        fileCount: files.length,
        elapsedMs: Date.now() - startTs
    });

    return {
        commitSha: newCommit.sha,
        treeSha: newTree.sha,
        branch,
        uploadedFilesCount: files.length,
        uploadedFiles: files.map((file) => file.relativePath)
    };
};

const computeGitBlobSha = (contentBuffer) => {
    const buf = Buffer.isBuffer(contentBuffer)
        ? contentBuffer
        : Buffer.from(contentBuffer || "");
    const header = Buffer.from(`blob ${buf.length}\0`, "utf8");
    return crypto.createHash("sha1").update(header).update(buf).digest("hex");
};

const normalizeTreeSignature = (entries = []) =>
    entries
        .filter((e) => e && e.type === "blob" && e.path && e.sha)
        .map((e) => `${e.mode || "100644"}:${e.sha}:${e.path}`)
        .sort()
        .join("\n");

/**
 * Complete snapshot replacement via GitHub Git Data API.
 * - Verifies repository identity & current HEAD matches expectedCommitSha (refuses external changes with 409).
 * - Reuses unchanged Git blob SHAs (computed locally as SHA-1 git blob).
 * - Omits base_tree so files deleted from the new ZIP are cleanly removed from the snapshot.
 * - Returns { noChanges: true } when resulting tree matches current HEAD (zero commits created).
 * - Never force-pushes, never rewrites history, never empties the repo.
 */
export const replaceRepositorySnapshot = async ({
    owner,
    repoName,
    expectedRepositoryId,
    expectedCommitSha,
    defaultBranch = "main",
    files,
    commitMessage = "Updated project upload via DeployMind",
    onCommitPrepared = null
}) => {
    const { org } = getGitHubConfig();
    if (typeof owner === "string" && owner.trim() && owner.trim().toLowerCase() !== org.toLowerCase()) {
        throw new GitHubServiceError(
            "Repository owner does not match the managed GitHub organization.",
            403,
            "REPOSITORY_OUTSIDE_MANAGED_ORG"
        );
    }

    if (!Array.isArray(files) || files.length === 0) {
        throw new GitHubServiceError(
            "Cannot replace repository snapshot with an empty file list.",
            400,
            "EMPTY_SOURCE_SNAPSHOT"
        );
    }

    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName);
    const branch = defaultBranch || "main";

    // 1. Verify repository identity & ownership
    const repoInfo = await githubRequest(`/repos/${encodedOrg}/${encodedRepo}`);
    if (expectedRepositoryId && repoInfo.id !== expectedRepositoryId) {
        throw new GitHubServiceError(
            "GitHub repository identity does not match stored project metadata.",
            409,
            "REPOSITORY_IDENTITY_MISMATCH"
        );
    }

    // 2. Fetch current branch HEAD and compare strictly against expectedCommitSha
    const branchRef = await getBranchRefWithRetry(org, repoName, branch);
    if (!branchRef || !branchRef.object?.sha) {
        throw new GitHubServiceError(
            `Unable to resolve default branch "${branch}" HEAD commit.`,
            409,
            "BRANCH_HEAD_UNAVAILABLE"
        );
    }
    const currentHeadSha = branchRef.object.sha;

    if (expectedCommitSha && currentHeadSha !== expectedCommitSha) {
        throw new GitHubServiceError(
            "Your project has changed outside DeployMind. Review the latest changes before updating.",
            409,
            "EXTERNAL_REPOSITORY_CHANGES",
            {
                expectedCommitSha,
                currentHeadSha
            }
        );
    }

    // 3. Fetch current commit tree (recursive) to compare & reuse unchanged blobs
    const currentCommit = await githubRequest(
        `/repos/${encodedOrg}/${encodedRepo}/git/commits/${currentHeadSha}`
    );
    const currentTreeSha = currentCommit.tree.sha;
    const currentTreePayload = await githubRequest(
        `/repos/${encodedOrg}/${encodedRepo}/git/trees/${currentTreeSha}?recursive=1`
    );
    if (currentTreePayload.truncated === true) {
        throw new GitHubServiceError(
            "Repository tree is too large for safe snapshot comparison. Refusing update to avoid unintended file deletions.",
            409,
            "REPOSITORY_TREE_TRUNCATED"
        );
    }
    const rawTreeEntries = Array.isArray(currentTreePayload.tree)
        ? currentTreePayload.tree
        : [];
    const hasSubmodule = rawTreeEntries.some((item) => item && item.type === "commit");
    if (hasSubmodule) {
        throw new GitHubServiceError(
            "Repository contains Git submodules or unsupported entries. Refusing automatic snapshot replacement to avoid data loss.",
            409,
            "UNSUPPORTED_REPOSITORY_ENTRIES"
        );
    }
    const existingBlobs = rawTreeEntries.filter((item) => item && item.type === "blob");
    const existingBlobBySha = new Set(existingBlobs.map((item) => item.sha));

    // 4. Compute local Git blob SHAs for incoming files without retaining all Buffers in RAM
    const desiredEntries = [];
    for (const file of files) {
        const content = await readFileContentBuffer(file);
        const blobSha = computeGitBlobSha(content);
        const digest = computeContentDigest(content);
        desiredEntries.push({
            path: file.relativePath,
            mode: "100644",
            type: "blob",
            sha: blobSha,
            digest,
            size: content.length,
            fullPath: file.fullPath || null,
            relativePath: file.relativePath,
            needsUpload: !existingBlobBySha.has(blobSha),
            ...(Buffer.isBuffer(file.content) || typeof file.content === "string"
                ? { content: file.content }
                : {})
        });
    }

    // 5. Compare complete normalized tree signature (handles different ZIP compression/order/timestamps)
    const currentSig = normalizeTreeSignature(existingBlobs);
    const desiredSig = normalizeTreeSignature(desiredEntries);
    if (currentSig === desiredSig) {
        return {
            noChanges: true,
            commitSha: currentHeadSha,
            previousCommitSha: currentHeadSha,
            treeSha: currentTreeSha,
            branch,
            uploadedFilesCount: desiredEntries.length,
            removedFilesCount: 0,
            repositoryId: repoInfo.id
        };
    }

    const desiredPathSet = new Set(desiredEntries.map((e) => e.path));
    const removedFilesCount = existingBlobs.filter((e) => !desiredPathSet.has(e.path)).length;

    // 6. Upload ONLY new/changed blobs in batches; reuse existing blob SHAs
    const filesToUpload = desiredEntries.filter((e) => e.needsUpload);
    const uploadedByPath = new Map();
    if (filesToUpload.length > 0) {
        const uploadedItems = await createBlobsInBatches(
            org,
            repoName,
            filesToUpload.map((e) => ({
                relativePath: e.path,
                fullPath: e.fullPath,
                size: e.size,
                ...(Buffer.isBuffer(e.content) || typeof e.content === "string"
                    ? { content: e.content }
                    : {})
            }))
        );
        for (const item of uploadedItems) {
            uploadedByPath.set(item.path, item.sha);
        }
    }

    const fullTreeItems = desiredEntries.map((e) => ({
        path: e.path,
        mode: e.mode,
        type: "blob",
        sha: uploadedByPath.get(e.path) || e.sha
    }));

    const expectedSnapshotByPath = new Map(
        desiredEntries.map((e) => {
            const uploadedSha = uploadedByPath.get(e.path);
            const expectedSha = uploadedSha && !isGitSha1(uploadedSha) ? uploadedSha : e.sha;
            return [e.path, { blobSha: expectedSha, digest: e.digest, size: e.size }];
        })
    );
    verifyTreeIntegrity({
        files: desiredEntries,
        treeItems: fullTreeItems,
        expectedByPath: expectedSnapshotByPath
    });

    // 7. Create complete replacement tree WITHOUT base_tree so deleted files are omitted cleanly
    const newTree = await githubRequest(
        `/repos/${encodedOrg}/${encodedRepo}/git/trees`,
        "POST",
        {
            tree: fullTreeItems
        }
    );

    // Secondary tree-SHA identity guard
    if (newTree.sha === currentTreeSha) {
        return {
            noChanges: true,
            commitSha: currentHeadSha,
            previousCommitSha: currentHeadSha,
            treeSha: currentTreeSha,
            branch,
            uploadedFilesCount: fullTreeItems.length,
            removedFilesCount: 0,
            repositoryId: repoInfo.id
        };
    }

    // 8. Re-check branch HEAD right before committing to minimize race window
    const freshRef = await getBranchRefWithRetry(org, repoName, branch);
    if (freshRef?.object?.sha && freshRef.object.sha !== currentHeadSha) {
        throw new GitHubServiceError(
            "Your project has changed outside DeployMind. Review the latest changes before updating.",
            409,
            "EXTERNAL_REPOSITORY_CHANGES",
            {
                expectedCommitSha: currentHeadSha,
                currentHeadSha: freshRef.object.sha
            }
        );
    }

    // 9. Create single commit with current HEAD as parent (preserves history)
    const newCommit = await githubRequest(
        `/repos/${encodedOrg}/${encodedRepo}/git/commits`,
        "POST",
        {
            message: commitMessage,
            tree: newTree.sha,
            parents: [currentHeadSha]
        }
    );

    // 9b. Persist durable recovery metadata BEFORE advancing branch HEAD.
    // If persistence fails here, abort cleanly without modifying the branch.
    if (typeof onCommitPrepared === "function") {
        await onCommitPrepared({
            commitSha: newCommit.sha,
            treeSha: newTree.sha,
            previousCommitSha: currentHeadSha,
            branch
        });
    }

    // 10. Non-forced ref update (GitHub rejects non-fast-forward automatically)
    try {
        await githubRequest(
            `/repos/${encodedOrg}/${encodedRepo}/git/refs/heads/${encodeURIComponent(branch)}`,
            "PATCH",
            {
                sha: newCommit.sha,
                force: false
            }
        );
    } catch (error) {
        if (error && (error.status === 422 || error.status === 409)) {
            throw new GitHubServiceError(
                "Your project has changed outside DeployMind. Review the latest changes before updating.",
                409,
                "EXTERNAL_REPOSITORY_CHANGES",
                {
                    expectedCommitSha: currentHeadSha,
                    pendingCommitSha: newCommit.sha
                }
            );
        }
        throw error;
    }

    return {
        noChanges: false,
        commitSha: newCommit.sha,
        previousCommitSha: currentHeadSha,
        treeSha: newTree.sha,
        branch,
        uploadedFilesCount: fullTreeItems.length,
        removedFilesCount,
        uploadedFilesCountChanged: filesToUpload.length,
        repositoryId: repoInfo.id
    };
};

/**
 * Restores a previous historical source snapshot by creating ONE new commit
 * referencing the historical tree SHA with the current trusted branch HEAD as parent.
 * Never force-pushes, resets, deletes history, or overwrites external GitHub changes.
 */
export const restoreRepositorySnapshot = async ({
    owner,
    repoName,
    expectedRepositoryId,
    expectedCommitSha,
    historicalCommitSha,
    historicalTreeSha = null,
    defaultBranch = "main",
    commitMessage = "Restored previous project version via DeployMind",
    onCommitPrepared = null
}) => {
    const { org } = getGitHubConfig();
    if (typeof owner === "string" && owner.trim() && owner.trim().toLowerCase() !== org.toLowerCase()) {
        throw new GitHubServiceError(
            "Repository owner does not match the managed GitHub organization.",
            403,
            "REPOSITORY_OUTSIDE_MANAGED_ORG"
        );
    }

    if (!historicalCommitSha || typeof historicalCommitSha !== "string") {
        throw new GitHubServiceError(
            "Historical commit SHA is required for restoration.",
            400,
            "HISTORICAL_SOURCE_UNAVAILABLE"
        );
    }

    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName);
    const branch = defaultBranch || "main";

    // 1. Verify repository identity & ownership
    const repoInfo = await githubRequest(`/repos/${encodedOrg}/${encodedRepo}`);
    if (expectedRepositoryId && repoInfo.id !== expectedRepositoryId) {
        throw new GitHubServiceError(
            "GitHub repository identity does not match stored project metadata.",
            409,
            "REPOSITORY_IDENTITY_MISMATCH"
        );
    }

    // 2. Retrieve current branch HEAD and protect against external edits
    const branchRef = await getBranchRefWithRetry(org, repoName, branch);
    if (!branchRef || !branchRef.object?.sha) {
        throw new GitHubServiceError(
            `Unable to resolve default branch "${branch}" HEAD commit.`,
            409,
            "BRANCH_HEAD_UNAVAILABLE"
        );
    }
    const currentHeadSha = branchRef.object.sha;

    if (expectedCommitSha && currentHeadSha !== expectedCommitSha) {
        throw new GitHubServiceError(
            "Your project has changed outside DeployMind. Review the latest changes before restoring.",
            409,
            "EXTERNAL_REPOSITORY_CHANGES",
            {
                expectedCommitSha,
                currentHeadSha
            }
        );
    }

    // 3. Resolve current HEAD commit tree SHA and verify historical commit/tree exist
    let currentCommit;
    let targetCommit;
    try {
        [currentCommit, targetCommit] = await Promise.all([
            githubRequest(`/repos/${encodedOrg}/${encodedRepo}/git/commits/${encodeURIComponent(currentHeadSha)}`),
            githubRequest(`/repos/${encodedOrg}/${encodedRepo}/git/commits/${encodeURIComponent(historicalCommitSha)}`)
        ]);
    } catch (error) {
        if (error && (error.status === 404 || error.status === 422)) {
            throw new GitHubServiceError(
                "The selected historical source commit is no longer available in this repository.",
                404,
                "HISTORICAL_SOURCE_UNAVAILABLE"
            );
        }
        throw error;
    }

    const currentTreeSha = currentCommit?.tree?.sha || null;
    const resolvedHistoricalTreeSha = historicalTreeSha || targetCommit?.tree?.sha || null;
    if (!resolvedHistoricalTreeSha) {
        throw new GitHubServiceError(
            "Unable to resolve the historical source tree for restoration.",
            404,
            "HISTORICAL_SOURCE_UNAVAILABLE"
        );
    }

    // 4. If historical tree already matches current HEAD tree -> NO_SOURCE_CHANGES
    if (currentTreeSha && currentTreeSha === resolvedHistoricalTreeSha) {
        return {
            noChanges: true,
            commitSha: currentHeadSha,
            previousCommitSha: currentHeadSha,
            treeSha: resolvedHistoricalTreeSha,
            branch,
            repositoryId: repoInfo.id
        };
    }

    // 5. Create ONE new commit referencing historical tree SHA with current HEAD as parent
    const newCommit = await githubRequest(
        `/repos/${encodedOrg}/${encodedRepo}/git/commits`,
        "POST",
        {
            message: commitMessage,
            tree: resolvedHistoricalTreeSha,
            parents: [currentHeadSha]
        }
    );

    if (!newCommit || !newCommit.sha) {
        throw new GitHubServiceError(
            "GitHub did not return a commit SHA for the restored snapshot.",
            502,
            "GITHUB_COMMIT_FAILED"
        );
    }

    // 6. Durably persist checkpoint BEFORE advancing branch HEAD
    if (typeof onCommitPrepared === "function") {
        await onCommitPrepared({
            commitSha: newCommit.sha,
            treeSha: resolvedHistoricalTreeSha,
            previousCommitSha: currentHeadSha
        });
    }

    // 7. Non-forced branch reference update
    try {
        await githubRequest(
            `/repos/${encodedOrg}/${encodedRepo}/git/refs/heads/${encodeURIComponent(branch)}`,
            "PATCH",
            {
                sha: newCommit.sha,
                force: false
            }
        );
    } catch (error) {
        if (error && (error.status === 422 || error.status === 409)) {
            throw new GitHubServiceError(
                "Your project has changed outside DeployMind. Review the latest changes before restoring.",
                409,
                "EXTERNAL_REPOSITORY_CHANGES",
                {
                    expectedCommitSha: currentHeadSha,
                    pendingCommitSha: newCommit.sha
                }
            );
        }
        throw error;
    }

    return {
        noChanges: false,
        commitSha: newCommit.sha,
        previousCommitSha: currentHeadSha,
        treeSha: resolvedHistoricalTreeSha,
        branch,
        repositoryId: repoInfo.id
    };
};

/**
 * Deletes a repository strictly within the configured GitHub organization
 * using official DELETE /repos/{owner}/{repo} (expects 204 No Content).
 * Refuses deletion if owner, organization, or repository ID does not match.
 * Does NOT expand token permissions and treats ambiguous 404 safely as failure/uncertain.
 */
export const deleteRepository = async ({
    owner,
    repoName,
    expectedRepositoryId
} = {}) => {
    const { org } = getGitHubConfig();

    if (typeof owner !== "string" || !owner.trim() || owner.trim().toLowerCase() !== org.toLowerCase()) {
        throw new GitHubServiceError(
            "Repository owner does not match the managed GitHub organization. Deletion refused for safety.",
            403,
            "REPOSITORY_OUTSIDE_MANAGED_ORG"
        );
    }

    if (typeof repoName !== "string" || !repoName.trim()) {
        throw new GitHubServiceError(
            "Repository name is required.",
            400,
            "INVALID_REPOSITORY_NAME"
        );
    }

    if (!Number.isInteger(expectedRepositoryId) || expectedRepositoryId <= 0) {
        throw new GitHubServiceError(
            "Verified GitHub repository ID is required before deletion.",
            400,
            "MISSING_REPOSITORY_IDENTITY"
        );
    }

    const encodedOrg = encodeURIComponent(org);
    const encodedRepo = encodeURIComponent(repoName.trim());

    let repoInfo;
    try {
        repoInfo = await githubRequest(`/repos/${encodedOrg}/${encodedRepo}`);
    } catch (error) {
        if (error && error.status === 404) {
            throw new GitHubServiceError(
                `GitHub repository "${org}/${repoName}" could not be verified (not found or token lacks access).`,
                404,
                "GITHUB_REPO_UNVERIFIED"
            );
        }
        throw error;
    }

    if (repoInfo.id !== expectedRepositoryId) {
        throw new GitHubServiceError(
            "GitHub repository ID does not match stored project metadata. Deletion refused for safety.",
            403,
            "REPOSITORY_IDENTITY_MISMATCH"
        );
    }

    if (!repoInfo.owner || String(repoInfo.owner.login).toLowerCase() !== org.toLowerCase()) {
        throw new GitHubServiceError(
            "GitHub repository owner could not be confirmed inside the managed organization.",
            403,
            "REPOSITORY_OUTSIDE_MANAGED_ORG"
        );
    }

    const { status } = await githubRequestWithMeta(
        `/repos/${encodedOrg}/${encodedRepo}`,
        "DELETE"
    );

    if (status !== 204 && status !== 200) {
        throw new GitHubServiceError(
            `Unexpected status (${status}) returned by GitHub while deleting repository.`,
            502,
            "GITHUB_DELETE_UNEXPECTED_STATUS"
        );
    }

    return {
        status: "deleted",
        owner: org,
        name: repoName.trim(),
        repositoryId: expectedRepositoryId,
        verified: true
    };
};

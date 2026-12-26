import crypto from "node:crypto";

import { uploadFilesToRepository } from "./github.service.js";
import {
    markStagedUploadCommitPrepared,
    renewStagedUploadLease
} from "./stagedUpload.service.js";

export const createProjectFromStagedUpload = async ({
    stagedUploadId,
    stagedUpload = null,
    userId,
    operationId = crypto.randomUUID(),
    repoName,
    defaultBranch = "main",
    files,
    commitMessage = "Initial project upload via DeployMind",
    onProgress = null,
    manageLease = true
}) => {
    let leaseRenewalTimer = null;
    if (manageLease && stagedUploadId && userId && operationId) {
        leaseRenewalTimer = setInterval(() => {
            renewStagedUploadLease({
                uploadId: stagedUploadId,
                operationId,
                userId
            }).catch(() => {});
        }, 120000);
        leaseRenewalTimer.unref();
    }

    try {
        const result = await uploadFilesToRepository(
            repoName,
            files,
            defaultBranch,
            commitMessage,
            {
                operationId,
                onProgress
            }
        );

        if (stagedUploadId && stagedUpload) {
            await markStagedUploadCommitPrepared({
                staged: stagedUpload,
                operationId,
                commitSha: result.commitSha,
                treeSha: result.treeSha || null
            });
        }

        return result;
    } finally {
        if (leaseRenewalTimer) clearInterval(leaseRenewalTimer);
    }
};

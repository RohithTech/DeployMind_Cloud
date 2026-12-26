import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { Worker, UnrecoverableError } from "bullmq";

import {
  getRedisWorkerConnection,
  getRedisHeartbeatConnection,
  getQueueSettings,
  closeRedisConnections
} from "../config/redis.js";
import {
  PROJECT_PROCESSING_QUEUE_NAME,
  PROJECT_PROCESSING_JOB_TYPES,
  PRODUCTION_WORKER_HEARTBEAT_KEY
} from "../queues/analysis.queue.js";
import {
  getStagedUploadById,
  claimAnalysisJob,
  claimStagedUpload,
  loadStagedUploadFiles,
  recordStagedProgress,
  recordAnalysisResult,
  recordAnalysisFailure,
  markStagedUploadConsumed,
  markStagedUploadFailed,
  renewStagedUploadLease,
  checkCancellationRequested,
  finalizeCancelledUpload
} from "../services/stagedUpload.service.js";
import { createProjectFromStagedUpload } from "../services/projectCreation.service.js";
import { createProjectVersion } from "../services/projectVersion.service.js";
import { createRepository } from "../services/github.service.js";
import { recordOperationLog } from "../services/operationLog.service.js";
import { Project, normalizeProjectSlug } from "../models/project.model.js";
import {
  extractAndValidateZip,
  hashProjectFilesStreaming
} from "../services/zip.service.js";
import { analyzeProjectRuleFirst } from "../services/ruleBasedAnalysis.service.js";
import { UPLOADS_DIR, EXTRACTED_DIR, cleanupPaths } from "../utils/cleanup.js";
import { ValidationError } from "../utils/fileValidator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

if (String(process.env.QUEUE_ENABLED || "false").trim().toLowerCase() !== "true") {
  console.log("[AnalysisWorker] Queue processing is disabled");
  process.exit(0);
}

const connectMongo = async () => {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is missing in .env");
  }
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000
  });
  await mongoose.connection.db.admin().ping();
  console.log("[AnalysisWorker] MongoDB connected");
};

const hashExtractedFiles = (files) => {
  const hash = crypto.createHash("sha256");
  const sorted = [...files].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath)
  );
  for (const file of sorted) {
    hash.update(`${file.relativePath}\0${file.size}\0`);
    if (Buffer.isBuffer(file.content)) {
      hash.update(file.content);
    } else {
      hash.update(String(file.content || ""));
    }
  }
  return hash.digest("hex");
};

const isNonRetryableError = (error) => {
  if (error instanceof UnrecoverableError) return true;
  if (error instanceof ValidationError) {
    return [400, 403, 404, 409, 410].includes(error.status);
  }
  return false;
};

const handleAnalyzeProjectJob = async (job) => {
  const uploadId =
    job.data && typeof job.data.uploadId === "string"
      ? job.data.uploadId.trim()
      : "";

  if (!uploadId) {
    throw new UnrecoverableError("Missing uploadId in analyze-project job payload.");
  }

  console.log(`[AnalysisWorker] Job received: ${job.id} (uploadId=${uploadId})`);
  await job.updateProgress(5);

  const existing = await getStagedUploadById({ uploadId });
  if (!existing) {
    throw new UnrecoverableError(`StagedUpload not found for uploadId=${uploadId}.`);
  }

  if (existing.status === "ready" || existing.status === "consumed") {
    await job.updateProgress(100);
    return {
      success: true,
      uploadId,
      status: existing.status,
      idempotent: true
    };
  }

  if (existing.status === "expired" || existing.status === "cancelled") {
    throw new UnrecoverableError(`StagedUpload is ${existing.status}.`);
  }

  const claimed = await claimAnalysisJob({
    uploadId,
    operationId: existing.operationId || null,
    allowFailedRetry: true
  });

  if (!claimed) {
    throw new UnrecoverableError(
      `Unable to claim analysis lock for uploadId=${uploadId} (status=${existing.status}).`
    );
  }

  const operationId = claimed.operationId;
  const analysisStart = Date.now();
  await recordOperationLog({
    userId: claimed.userId,
    uploadId,
    operationId,
    operationType: "analysis",
    stage: "analysis_started",
    message: "Project analysis started.",
    metadata: {
      jobId: job.id ? String(job.id) : null,
      attempt: (job.attemptsMade || 0) + 1
    }
  });
  const assertNotCancelled = async () => {
    const cancelled = await checkCancellationRequested({ uploadId });
    if (cancelled) {
      await finalizeCancelledUpload({ uploadId, operationId }).catch(() => {});
      throw new UnrecoverableError("Operation cancelled by user.");
    }
  };
  const updateProgress = async (stage, percent) => {
    await assertNotCancelled();
    await job.updateProgress(percent);
    const updated = await recordStagedProgress({
      uploadId,
      operationId,
      processingStage: stage,
      processingProgress: percent
    });
    if (!updated) {
      throw new Error("Processing lease lost or operation superseded.");
    }
  };

  try {
    await updateProgress("staged_upload_retrieved", 10);

    const uploadDir = path.resolve(UPLOADS_DIR, claimed.internalStorageKey);
    const extractDir = path.resolve(EXTRACTED_DIR, claimed.internalStorageKey);
    const zipPath = path.resolve(uploadDir, claimed.zipFilename);

    if (
      !zipPath.startsWith(uploadDir + path.sep) ||
      !fs.existsSync(zipPath)
    ) {
      throw new ValidationError(
        "Staged ZIP file is missing or invalid.",
        404,
        "STAGED_ZIP_MISSING"
      );
    }

    await updateProgress("zip_validation", 20);

    // Ensure clean extraction directory on retries
    await cleanupPaths(extractDir);
    await fs.promises.mkdir(extractDir, { recursive: true });

    await updateProgress("source_extraction", 40);
    const extraction = await extractAndValidateZip(zipPath, extractDir, {
      metadataForBinaryAssets: true
    });

    await updateProgress("framework_detection", 75);
    const analysisResult = await analyzeProjectRuleFirst(extraction.files, {
      disableAiFallback: true
    });

    await recordOperationLog({
      userId: claimed.userId,
      uploadId,
      operationId,
      operationType: "analysis",
      stage: "framework_detected",
      message: "Framework detection completed.",
      metadata: {
        detectedFramework:
          analysisResult?.detectedFramework ||
          analysisResult?.framework ||
          null,
        projectType: analysisResult?.projectType || null,
        language: analysisResult?.language || null,
        confidenceScore: analysisResult?.confidenceScore ?? null
      }
    });

    await updateProgress("persisting_analysis", 95);
    const extractedDigest = await hashProjectFilesStreaming(extraction.files);
    const projectRootRelative =
      path.relative(extraction.extractDir, extraction.projectRoot)
        .split(path.sep)
        .join("/") || ".";

    const persisted = await recordAnalysisResult({
      uploadId,
      operationId,
      extraction,
      analysisResult,
      stats: extraction.stats,
      extractedDigest,
      projectRootRelative
    });

    if (!persisted) {
      throw new Error("Failed to persist analysis result (lease lost).");
    }

    await job.updateProgress(100);
    await recordOperationLog({
      userId: claimed.userId,
      uploadId,
      operationId,
      operationType: "analysis",
      stage: "analysis_completed",
      message: "Project analysis completed successfully.",
      durationMs: Date.now() - analysisStart,
      metadata: {
        detectedFramework: persisted.detectedFramework || null,
        projectType: persisted.projectType || null
      }
    });
    console.log(`[AnalysisWorker] Analysis completed: ${job.id} (uploadId=${uploadId})`);

    return {
      success: true,
      uploadId,
      status: "ready",
      detectedFramework: persisted.detectedFramework
    };
  } catch (error) {
    const maxAttempts = job.opts?.attempts || 1;
    const isFinalAttempt = (job.attemptsMade + 1) >= maxAttempts;
    const nonRetryable = isNonRetryableError(error) || isFinalAttempt;
    await recordAnalysisFailure({
      uploadId,
      operationId,
      error,
      retryable: !nonRetryable
    }).catch(() => {});

    await recordOperationLog({
      userId: claimed.userId,
      uploadId,
      operationId,
      operationType: "analysis",
      stage: "analysis_failed",
      level: "error",
      message: error?.message || "Project analysis failed.",
      errorCode: error?.code || "ANALYSIS_FAILED",
      durationMs: Date.now() - analysisStart,
      metadata: {
        retryable: !nonRetryable,
        attempt: (job.attemptsMade || 0) + 1
      }
    });

    if (nonRetryable) {
      console.error(
        `[AnalysisWorker] Terminal failure: ${job.id} (uploadId=${uploadId}): ${error.message}`
      );
      throw new UnrecoverableError(error.message || "Terminal analysis failure.");
    }

    console.warn(
      `[AnalysisWorker] Retryable failure: ${job.id} (uploadId=${uploadId}): ${error.message}`
    );
    throw error;
  }
};

const startLeaseHeartbeat = ({ uploadId, operationId, userId, intervalMs = 60000 }) => {
  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    renewStagedUploadLease({ uploadId, operationId, userId })
      .catch(() => {})
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
};

const handleCreateRepositoryJob = async (job) => {
  const uploadId =
    job.data && typeof job.data.uploadId === "string"
      ? job.data.uploadId.trim()
      : "";
  const requestedOpId =
    job.data && typeof job.data.operationId === "string"
      ? job.data.operationId.trim()
      : "";

  if (!uploadId || !requestedOpId) {
    throw new UnrecoverableError(
      "Missing uploadId or operationId in create-repository job payload."
    );
  }

  const jobStart = Date.now();
  const logStep = (msg, start = null) => {
    const suffix = start !== null ? ` (${Date.now() - start}ms)` : "";
    console.log(`[RepoWorker] [${uploadId}] ${msg}${suffix}`);
  };

  logStep(`Job received: ${job.id}`);
  await job.updateProgress(5);

  let t = Date.now();
  logStep("Loading staged upload");
  const existing = await getStagedUploadById({ uploadId });
  if (!existing) {
    throw new UnrecoverableError(`StagedUpload not found for uploadId=${uploadId}.`);
  }
  logStep(`Staged upload loaded (status=${existing.status})`, t);

  if (existing.status === "consumed") {
    await job.updateProgress(100);
    return {
      success: true,
      uploadId,
      projectId: existing.projectId ? String(existing.projectId) : null,
      status: "consumed",
      idempotent: true
    };
  }

  t = Date.now();
  logStep("Claiming operation");
  let claimed;
  try {
    claimed = await claimStagedUpload({
      uploadId,
      userId: existing.userId,
      expectedOperationId: requestedOpId
    });
  } catch (claimError) {
    console.error(
      `[RepoWorker] [${uploadId}] Claim failed: ${claimError?.message || "Unknown claim error"}`
    );
    throw claimError;
  }
  logStep(`Operation claimed (alreadyConsumed=${claimed.alreadyConsumed})`, t);

  if (claimed.alreadyConsumed) {
    await job.updateProgress(100);
    return {
      success: true,
      uploadId,
      projectId: claimed.staged?.projectId ? String(claimed.staged.projectId) : null,
      status: "consumed",
      idempotent: true
    };
  }

  const operationId = claimed.operationId;
  const stopHeartbeat = startLeaseHeartbeat({
    uploadId,
    operationId,
    userId: existing.userId
  });

  const assertNotCancelled = async () => {
    const cancelled = await checkCancellationRequested({ uploadId });
    if (cancelled) {
      await finalizeCancelledUpload({ uploadId, operationId }).catch(() => {});
      throw new UnrecoverableError("Operation cancelled by user.");
    }
  };

  const updateProgress = async (stage, percent) => {
    await assertNotCancelled();
    await job.updateProgress(percent);
    const updated = await recordStagedProgress({
      uploadId,
      operationId,
      processingStage: stage,
      processingProgress: percent
    });
    if (!updated) {
      throw new Error("Processing lease lost or operation superseded.");
    }
  };

  try {
    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      operationId,
      operationType: "repository_creation",
      stage: "repository_started",
      message: "Repository creation started.",
      metadata: {
        jobId: job.id ? String(job.id) : null
      }
    });
    const logStage = (stage, start) => {
      console.log(
        `[AnalysisWorker] [Repo:${uploadId}] ${stage} (${Date.now() - start}ms, total=${Date.now() - jobStart}ms)`
      );
    };

    let t = Date.now();
    await updateProgress("staged_upload_retrieved", 10);
    const loaded = await loadStagedUploadFiles(claimed.staged);
    logStage("source_files_loaded_and_verified", t);
    await updateProgress("source_integrity_verified", 20);

    const config = claimed.staged.validatedBuildConfig || {};
    const projectName = config.projectName || claimed.staged.originalFilename.replace(/\.zip$/i, "");
    const slug = normalizeProjectSlug(projectName) || `project-${uploadId.slice(0, 8)}`;
    const repoName = config.repoName || slug;
    const visibility = config.visibility === "public" ? "public" : "private";
    const defaultBranch = config.defaultBranch || "main";

    t = Date.now();
    await updateProgress("github_repository_preparing", 40);
    const repoResult = await createRepository(repoName, {
      visibility,
      private: visibility !== "public"
    });
    const resolvedRepoId = repoResult?.repositoryId ?? null;
    const resolvedRepoName = repoResult?.name || repoResult?.repositoryName || repoName;
    const resolvedRepoOwner = repoResult?.owner || null;
    const resolvedRepoUrl = repoResult?.url || repoResult?.repositoryUrl || null;
    logStage(`github_repo_ready(id=${resolvedRepoId},name=${resolvedRepoName})`, t);
    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      operationId,
      operationType: "repository_creation",
      stage: "github_repository_prepared",
      message: "GitHub repository prepared.",
      durationMs: Date.now() - t,
      metadata: {
        repositoryId: resolvedRepoId,
        repositoryName: resolvedRepoName,
        visibility
      }
    });

    t = Date.now();
    const uploadResult = await createProjectFromStagedUpload({
      stagedUploadId: uploadId,
      stagedUpload: claimed.staged,
      userId: existing.userId,
      operationId,
      repoName: resolvedRepoName,
      defaultBranch,
      files: loaded.files,
      manageLease: false,
      onProgress: (pct) => {
        const mapped = Math.min(80, Math.max(50, Math.round(50 + (pct * 0.3))));
        job.updateProgress(mapped).catch(() => {});
      }
    });
    logStage(`files_uploaded_and_committed(sha=${uploadResult?.commitSha || "none"})`, t);
    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      operationId,
      operationType: "repository_creation",
      stage: "source_committed",
      message: "Source files committed to GitHub repository.",
      durationMs: Date.now() - t,
      metadata: {
        commitSha: uploadResult?.commitSha ? String(uploadResult.commitSha).slice(0, 40) : null,
        fileCount: loaded.files.length
      }
    });

    t = Date.now();
    await updateProgress("persisting_project", 90);
    const projectDoc = await Project.create({
      userId: existing.userId,
      name: projectName,
      slug,
      description: config.description || null,
      visibility,
      detectedFramework: claimed.staged.detectedFramework || null,
      projectType: claimed.staged.projectType || "other",
      language: claimed.staged.language || null,
      buildConfig: {
        buildCommand: config.buildCommand || null,
        installCommand: config.installCommand || null,
        startCommand: config.startCommand || null,
        outputDir: config.outputDir || null,
        rootDirectory: config.rootDirectory || null,
        packageManager: config.packageManager || null,
        runtimeVersion: config.runtimeVersion || null
      },
      github: {
        repositoryId: resolvedRepoId,
        owner: resolvedRepoOwner,
        name: resolvedRepoName,
        repositoryUrl: resolvedRepoUrl,
        defaultBranch,
        lastCommitSha: uploadResult.commitSha || null
      },
      status: "active"
    });
    logStage(`project_persisted(projectId=${projectDoc._id})`, t);
    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      projectId: projectDoc._id,
      operationId,
      operationType: "repository_creation",
      stage: "project_persisted",
      message: "Project record persisted in MongoDB.",
      durationMs: Date.now() - t,
      metadata: {
        detectedFramework: projectDoc.detectedFramework || null,
        projectType: projectDoc.projectType || null
      }
    });

    t = Date.now();
    await updateProgress("persisting_version", 95);
    if (resolvedRepoId && uploadResult.commitSha) {
      await createProjectVersion({
        projectId: projectDoc._id,
        userId: existing.userId,
        repositoryId: resolvedRepoId,
        commitSha: uploadResult.commitSha,
        treeSha: uploadResult.treeSha || null,
        branch: defaultBranch,
        source: "initial_upload",
        versionMessage: "Initial project upload via DeployMind",
        uploadedZipFilename: claimed.staged.originalFilename,
        uploadedFilesCount: loaded.files.length
      });
      logStage("project_version_persisted", t);
      await recordOperationLog({
        userId: existing.userId,
        uploadId,
        projectId: projectDoc._id,
        operationId,
        operationType: "repository_creation",
        stage: "project_version_persisted",
        message: "Initial project version persisted in MongoDB.",
        durationMs: Date.now() - t,
        metadata: {
          commitSha: String(uploadResult.commitSha).slice(0, 40),
          versionNumber: 1
        }
      });
    }

    t = Date.now();
    await markStagedUploadConsumed({
      staged: claimed.staged,
      operationId,
      projectId: projectDoc._id,
      commitSha: uploadResult.commitSha || null,
      treeSha: uploadResult.treeSha || null,
      resultSnapshot: {
        projectId: String(projectDoc._id),
        repositoryId: resolvedRepoId,
        repositoryUrl: resolvedRepoUrl
      }
    });
    logStage("staged_upload_consumed", t);

    t = Date.now();
    await cleanupPaths(loaded.uploadDir, loaded.extractDir).catch(() => {});
    logStage("temp_dirs_cleaned", t);
    await job.updateProgress(100);
    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      projectId: projectDoc._id,
      operationId,
      operationType: "repository_creation",
      stage: "completed",
      message: "Project and initial version created successfully.",
      durationMs: Date.now() - jobStart,
      metadata: {
        detectedFramework: claimed.staged.detectedFramework || null,
        repositoryId: resolvedRepoId
      }
    });

    console.log(`[AnalysisWorker] Repository job completed: ${job.id} (projectId=${projectDoc._id})`);
    return {
      success: true,
      uploadId,
      projectId: String(projectDoc._id),
      repositoryId: resolvedRepoId,
      status: "consumed"
    };
  } catch (error) {
    await markStagedUploadFailed({
      staged: claimed.staged,
      operationId,
      error
    }).catch(() => {});

    await recordOperationLog({
      userId: existing.userId,
      uploadId,
      operationId,
      operationType: "repository_creation",
      stage: "repository_failed",
      level: "error",
      message: error?.message || "Repository creation failed.",
      errorCode: error?.code || "REPOSITORY_CREATION_FAILED",
      durationMs: Date.now() - jobStart
    });

    console.error(`[AnalysisWorker] Repository job failed: ${job.id}: ${error.message}`);
    throw new UnrecoverableError(error.message || "Repository creation failed.");
  } finally {
    stopHeartbeat();
  }
};

const startWorker = async () => {
  await connectMongo();

  const settings = getQueueSettings();
  const workerConnection = getRedisWorkerConnection();
  let shuttingDown = false;

  const worker = new Worker(
    PROJECT_PROCESSING_QUEUE_NAME,
    async (job) => {
      if (job.name === PROJECT_PROCESSING_JOB_TYPES.ANALYZE_PROJECT) {
        return handleAnalyzeProjectJob(job);
      }
      if (job.name === PROJECT_PROCESSING_JOB_TYPES.CREATE_REPOSITORY) {
        return handleCreateRepositoryJob(job);
      }
      throw new UnrecoverableError(
        `Unsupported job type '${job.name}' for project processing worker.`
      );
    },
    {
      connection: workerConnection,
      prefix: settings.prefix,
      concurrency: settings.concurrency
    }
  );

  const heartbeatConnection = getRedisHeartbeatConnection();
  let heartbeatTimer = null;

  worker.on("ready", async () => {
    try {
      await heartbeatConnection.set(PRODUCTION_WORKER_HEARTBEAT_KEY, "ready", "EX", 90);
    } catch {
      console.error("[AnalysisWorker] Failed to register worker heartbeat");
    }
    heartbeatTimer = setInterval(() => {
      heartbeatConnection
        .set(PRODUCTION_WORKER_HEARTBEAT_KEY, "ready", "EX", 90)
        .catch(() => {});
    }, 30000);
    heartbeatTimer.unref();
    console.log("[AnalysisWorker] Redis connected and worker ready");
  });

  let lastWorkerErrorLogAt = 0;
  worker.on("error", (error) => {
    const now = Date.now();
    if (now - lastWorkerErrorLogAt >= 30000) {
      lastWorkerErrorLogAt = now;
      console.warn(
        `[AnalysisWorker] Transient error (code=${error?.code || "unknown"}): ${error?.message || "Unknown worker error"}`
      );
    }
  });

  worker.on("active", (job) => {
    console.log(`[AnalysisWorker] Job active: ${job?.id} (${job?.name})`);
  });

  worker.on("completed", (job) => {
    console.log(`[AnalysisWorker] Job completed: ${job?.id} (${job?.name})`);
  });

  worker.on("failed", (job, error) => {
    console.error(
      `[AnalysisWorker] Job failed: ${job?.id} (${job?.name}): ${error?.message || "Unknown error"}`
    );
  });

  worker.on("stalled", (jobId) => {
    console.warn(`[AnalysisWorker] Job stalled: ${jobId}`);
  });

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    console.log(`[AnalysisWorker] Shutting down (${signal})...`);
    await heartbeatConnection.del(PRODUCTION_WORKER_HEARTBEAT_KEY).catch(() => {});
    await worker.close().catch(() => {});
    await closeRedisConnections().catch(() => {});
    await mongoose.disconnect().catch(() => {});
    console.log(`[AnalysisWorker] Shutdown complete (${signal})`);
  };

  process.once("SIGINT", () => shutdown("SIGINT").then(() => process.exit(0)));
  process.once("SIGTERM", () => shutdown("SIGTERM").then(() => process.exit(0)));
};

startWorker().catch((error) => {
  console.error(`[AnalysisWorker] Startup failed: ${error?.message || "Unknown error"}`);
  process.exit(1);
});

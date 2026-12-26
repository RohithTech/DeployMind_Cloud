import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { Project } from "../models/project.model.js";
import { ProjectVersion } from "../models/projectVersion.model.js";
import { StagedUpload } from "../models/stagedUpload.model.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

const APPLY_CHANGES = process.argv.includes("--apply");

const isValidFramework = (value) =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().toLowerCase() !== "unknown";

const buildReconciliationPlan = async () => {
    const candidates = await Project.find({
        status: { $ne: "deleted" },
        $or: [
            { detectedFramework: null },
            { detectedFramework: { $exists: false } },
            { detectedFramework: "" },
            { detectedFramework: "Unknown" }
        ]
    })
        .select({
            _id: 1,
            name: 1,
            slug: 1,
            status: 1,
            detectedFramework: 1,
            projectType: 1,
            language: 1,
            github: 1,
            buildConfig: 1,
            latestVersionId: 1,
            latestVersionNumber: 1,
            createdAt: 1
        })
        .sort({ createdAt: 1 })
        .lean();

    const plan = [];

    for (const project of candidates) {
        const currentFramework = project.detectedFramework ?? null;
        const commitSha = project.github?.lastCommitSha || null;

        let verifiedFramework = null;
        let evidenceSource = null;
        let evidenceDetails = null;
        let safeToReconcile = false;
        let manualReviewRequired = true;
        let versionEntryIdToSync = null;

        // 1. Check associated staged_uploads record
        const stagedUploads = await StagedUpload.find({ projectId: project._id })
            .sort({ consumedAt: -1, updatedAt: -1 })
            .select({
                uploadId: 1,
                status: 1,
                detectedFramework: 1,
                projectType: 1,
                language: 1,
                commitSha: 1,
                consumedAt: 1
            })
            .lean();

        const exactCommitStaged = commitSha
            ? stagedUploads.find(
                  (s) => s.commitSha === commitSha && isValidFramework(s.detectedFramework)
              )
            : null;
        const anyVerifiedStaged = stagedUploads.find((s) =>
            isValidFramework(s.detectedFramework)
        );

        if (exactCommitStaged) {
            verifiedFramework = exactCommitStaged.detectedFramework.trim();
            evidenceSource = "staged_upload_exact_commit";
            evidenceDetails = {
                uploadId: exactCommitStaged.uploadId,
                status: exactCommitStaged.status,
                commitShaMatched: true,
                projectType: exactCommitStaged.projectType || null,
                language: exactCommitStaged.language || null
            };
            safeToReconcile = true;
            manualReviewRequired = false;
        } else if (anyVerifiedStaged && stagedUploads.length === 1) {
            verifiedFramework = anyVerifiedStaged.detectedFramework.trim();
            evidenceSource = "staged_upload_single_record";
            evidenceDetails = {
                uploadId: anyVerifiedStaged.uploadId,
                status: anyVerifiedStaged.status,
                commitShaMatched: false,
                projectType: anyVerifiedStaged.projectType || null,
                language: anyVerifiedStaged.language || null
            };
            safeToReconcile = true;
            manualReviewRequired = true;
        }

        // 2. Check existing project_versions metadata
        const versionHistory = await ProjectVersion.findOne({ projectId: project._id })
            .select({ versions: 1 })
            .lean();
        const versions = Array.isArray(versionHistory?.versions)
            ? versionHistory.versions
            : [];

        const matchingVersion = commitSha
            ? versions.find((v) => v.commitSha === commitSha)
            : versions[versions.length - 1] || null;

        if (!verifiedFramework && matchingVersion && isValidFramework(matchingVersion.detectedFramework)) {
            verifiedFramework = matchingVersion.detectedFramework.trim();
            evidenceSource = "project_version";
            evidenceDetails = {
                versionId: String(matchingVersion._id),
                versionNumber: matchingVersion.versionNumber,
                commitShaMatched: Boolean(commitSha && matchingVersion.commitSha === commitSha)
            };
            safeToReconcile = true;
            manualReviewRequired = false;
        } else if (
            verifiedFramework &&
            matchingVersion &&
            !isValidFramework(matchingVersion.detectedFramework)
        ) {
            versionEntryIdToSync = matchingVersion._id;
        }

        plan.push({
            projectId: String(project._id),
            name: project.name,
            status: project.status,
            existingFramework: currentFramework,
            verifiedReplacementFramework: verifiedFramework,
            evidenceSource: evidenceSource || "none",
            evidenceDetails,
            safeToReconcile,
            manualReviewRequired,
            versionEntryMissingFramework: Boolean(versionEntryIdToSync),
            versionEntryIdToSync: versionEntryIdToSync ? String(versionEntryIdToSync) : null,
            recommendedAction: safeToReconcile
                ? manualReviewRequired
                    ? "review_then_reconcile"
                    : "reconcile"
                : "reanalyze_required"
        });
    }

    return plan;
};

const run = async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is missing in backend/.env");
    }

    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 10000
    });
    console.log(`[reconcile] Connected to database: ${mongoose.connection.name}`);
    console.log(`[reconcile] Mode: ${APPLY_CHANGES ? "APPLY" : "DRY-RUN (no records modified)"}`);

    const plan = await buildReconciliationPlan();

    console.log(`[reconcile] Found ${plan.length} project(s) with missing/unknown detectedFramework.`);
    console.log(JSON.stringify(plan, null, 2));

    if (APPLY_CHANGES) {
        let updatedProjects = 0;
        let updatedVersions = 0;

        for (const item of plan) {
            if (!item.safeToReconcile || item.manualReviewRequired || !item.verifiedReplacementFramework) {
                console.log(`[reconcile] Skipping ${item.projectId} (${item.name}): requires manual review or re-analysis.`);
                continue;
            }

            const projectUpdate = await Project.updateOne(
                {
                    _id: item.projectId,
                    $or: [
                        { detectedFramework: null },
                        { detectedFramework: { $exists: false } },
                        { detectedFramework: "" },
                        { detectedFramework: "Unknown" }
                    ]
                },
                { $set: { detectedFramework: item.verifiedReplacementFramework } }
            );
            if (projectUpdate.modifiedCount > 0) {
                updatedProjects += 1;
                console.log(`[reconcile] Updated project ${item.projectId} (${item.name}) -> ${item.verifiedReplacementFramework}`);
            }

            if (item.versionEntryIdToSync) {
                const versionUpdate = await ProjectVersion.updateOne(
                    {
                        projectId: item.projectId,
                        "versions._id": new mongoose.Types.ObjectId(item.versionEntryIdToSync)
                    },
                    {
                        $set: {
                            "versions.$.detectedFramework": item.verifiedReplacementFramework
                        }
                    }
                );
                if (versionUpdate.modifiedCount > 0) {
                    updatedVersions += 1;
                    console.log(`[reconcile] Synced version entry ${item.versionEntryIdToSync} -> ${item.verifiedReplacementFramework}`);
                }
            }
        }

        console.log(`[reconcile] Applied updates: ${updatedProjects} project(s), ${updatedVersions} version entry(ies).`);
    } else {
        console.log("[reconcile] Dry-run complete. Re-run with --apply only after approving the report above.");
    }

    await mongoose.disconnect();
};

run().catch(async (error) => {
    console.error("[reconcile] Failed:", error.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});

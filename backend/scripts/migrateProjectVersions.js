/**
 * Standalone migration script: Flat `project_versions` documents -> ONE embedded
 * version-history document per project.
 *
 * SAFETY INVARIANTS:
 * - Defaults to `--dry-run` (read-only).
 * - NEVER runs automatically from server.js.
 * - Requires explicit `--execute --confirm-db=<EXACT_DATABASE_NAME>` to write.
 * - Writes grouped output to `project_versions_staging` FIRST; never overwrites
 *   or deletes the live `project_versions` collection automatically.
 * - Does NOT call syncIndexes() or drop obsolete indexes automatically.
 *
 * Usage:
 *   node scripts/migrateProjectVersions.js --dry-run
 *   node scripts/migrateProjectVersions.js --execute --confirm-db=<DB_NAME>
 */

import "dotenv/config";
import mongoose from "mongoose";

const MAX_SAFE_BYTES = 14 * 1024 * 1024;
const STAGING_COLLECTION = "project_versions_staging";
const SOURCE_COLLECTION = "project_versions";

const parseArgs = () => {
    const args = process.argv.slice(2);
    const execute = args.includes("--execute");
    const confirmArg = args.find((a) => a.startsWith("--confirm-db="));
    const confirmDb = confirmArg ? confirmArg.split("=").slice(1).join("=").trim() : null;
    return { execute, dryRun: !execute, confirmDb };
};

const run = async () => {
    const { execute, dryRun, confirmDb } = parseArgs();
    const mongoUri = process.env.MONGO_URI;

    if (!mongoUri) {
        console.error("ERROR: MONGO_URI is not defined.");
        process.exit(1);
    }

    await mongoose.connect(mongoUri, { autoIndex: false });
    const db = mongoose.connection.db;
    const dbName = db.databaseName;

    if (execute && confirmDb !== dbName) {
        console.error(
            `ABORT: --execute requires --confirm-db=${dbName} (received: ${confirmDb || "none"}).`
        );
        await mongoose.disconnect();
        process.exit(1);
    }

    console.log(`Connected to database: ${dbName}`);
    console.log(`Mode: ${dryRun ? "DRY-RUN (no writes)" : "EXECUTE (writes to staging collection)"}`);

    const sourceCol = db.collection(SOURCE_COLLECTION);
    const projectsCol = db.collection("projects");
    const allDocs = await sourceCol.find({}).toArray();

    const flatDocs = allDocs.filter((d) => !Array.isArray(d.versions));
    const alreadyEmbedded = allDocs.filter((d) => Array.isArray(d.versions));

    console.log(`Found ${allDocs.length} total documents (${flatDocs.length} flat, ${alreadyEmbedded.length} embedded).`);

    // Group flat documents by projectId
    const byProject = new Map();
    for (const doc of flatDocs) {
        const key = String(doc.projectId);
        if (!byProject.has(key)) byProject.set(key, []);
        byProject.get(key).push(doc);
    }

    const report = {
        groupedProjects: byProject.size,
        warnings: [],
        errors: [],
        stagedDocs: []
    };

    for (const [projectIdStr, docs] of byProject.entries()) {
        // Sort ascending by versionNumber
        docs.sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));

        const seenVersions = new Set();
        const seenCommits = new Set();
        const embeddedVersions = [];

        const projectDoc = await projectsCol.findOne({ _id: docs[0].projectId });
        if (!projectDoc) {
            report.warnings.push(`Project ${projectIdStr} not found in active projects (may be deleted_projects).`);
        }

        for (const doc of docs) {
            if (seenVersions.has(doc.versionNumber)) {
                report.errors.push(`Duplicate versionNumber ${doc.versionNumber} in project ${projectIdStr}`);
                continue;
            }
            seenVersions.add(doc.versionNumber);

            if (doc.commitSha && seenCommits.has(doc.commitSha)) {
                report.errors.push(`Duplicate commitSha ${doc.commitSha} in project ${projectIdStr}`);
            }
            if (doc.commitSha) seenCommits.add(doc.commitSha);

            // Detect self-referencing Version 1 previousCommitSha bug
            let prevSha = doc.previousCommitSha ?? null;
            if (doc.source === "initial_upload" && prevSha === doc.commitSha) {
                report.warnings.push(
                    `Project ${projectIdStr} v${doc.versionNumber}: self-referencing previousCommitSha (${prevSha}) -> normalized to null in staging.`
                );
                prevSha = null;
            }

            if (projectDoc && String(doc.userId) !== String(projectDoc.userId)) {
                report.errors.push(
                    `Ownership mismatch on project ${projectIdStr} v${doc.versionNumber}: version.userId=${doc.userId} vs project.userId=${projectDoc.userId}`
                );
            }

            embeddedVersions.push({
                _id: doc._id, // Preserve original ObjectId so projects.latestVersionId stays valid
                versionNumber: doc.versionNumber,
                repositoryId: doc.repositoryId,
                commitSha: doc.commitSha,
                previousCommitSha: prevSha,
                treeSha: doc.treeSha ?? null,
                branch: doc.branch || "main",
                source: doc.source,
                restoredFromVersionId: doc.restoredFromVersionId ?? null,
                versionMessage: doc.versionMessage ?? null,
                uploadedZipFilename: doc.uploadedZipFilename ?? null,
                uploadedFilesCount: doc.uploadedFilesCount ?? null,
                detectedFramework: doc.detectedFramework ?? null,
                language: doc.language ?? null,
                projectType: doc.projectType ?? null,
                buildConfig: doc.buildConfig ?? {},
                capturedAt: doc.capturedAt ?? doc.createdAt ?? new Date(),
                createdAt: doc.createdAt ?? new Date()
            });
        }

        const latest = embeddedVersions[embeddedVersions.length - 1];
        const parentDoc = {
            projectId: docs[0].projectId,
            userId: docs[0].userId,
            repositoryId: latest?.repositoryId || docs[0].repositoryId,
            latestVersionNumber: latest?.versionNumber || 0,
            totalVersions: embeddedVersions.length,
            versions: embeddedVersions,
            createdAt: docs[0].createdAt ?? new Date(),
            updatedAt: latest?.createdAt ?? new Date()
        };

        const estBytes = Buffer.byteLength(JSON.stringify(parentDoc), "utf8");
        if (estBytes > MAX_SAFE_BYTES) {
            report.errors.push(
                `Project ${projectIdStr} exceeds safe size threshold (${estBytes} bytes > ${MAX_SAFE_BYTES}).`
            );
        }

        if (projectDoc && projectDoc.latestVersionId) {
            const match = embeddedVersions.some(
                (v) => String(v._id) === String(projectDoc.latestVersionId)
            );
            if (!match) {
                report.warnings.push(
                    `Project ${projectIdStr}: latestVersionId (${projectDoc.latestVersionId}) not found in embedded versions.`
                );
            }
        }

        report.stagedDocs.push(parentDoc);
    }

    console.log(`\nSummary:`);
    console.log(`  Grouped projects: ${report.groupedProjects}`);
    console.log(`  Warnings:         ${report.warnings.length}`);
    console.log(`  Errors:           ${report.errors.length}`);

    if (report.warnings.length > 0) {
        console.log("\nWarnings:");
        for (const w of report.warnings) console.log(`  - ${w}`);
    }

    if (report.errors.length > 0) {
        console.error("\nErrors (staging blocked until resolved):");
        for (const e of report.errors) console.error(`  - ${e}`);
        await mongoose.disconnect();
        process.exit(1);
    }

    if (execute && report.stagedDocs.length > 0) {
        const stagingCol = db.collection(STAGING_COLLECTION);
        await stagingCol.deleteMany({});
        await stagingCol.insertMany(report.stagedDocs);
        console.log(`\nWrote ${report.stagedDocs.length} grouped document(s) to ${STAGING_COLLECTION}.`);
        console.log("Verify staging data, back up project_versions, swap collections during maintenance window,");
        console.log("and THEN create unique index { projectId: 1 } (uniq_project_version_history).");
    } else if (dryRun) {
        console.log("\nDry-run complete. No database changes were made.");
    }

    await mongoose.disconnect();
};

run().catch((error) => {
    console.error("Migration script failed:", error);
    process.exit(1);
});

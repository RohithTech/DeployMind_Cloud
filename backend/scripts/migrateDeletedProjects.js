import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { Project } from "../models/project.model.js";
import { DeletedProject } from "../models/deletedProject.model.js";
import { archiveDeletedProject } from "../services/deletedProject.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const INELIGIBLE_CLEANUP_STATUSES = new Set([
    "processing",
    "partially_completed",
    "uncertain"
]);

const parseArgs = (argv) => {
    const execute = argv.includes("--execute");
    const confirmArg = argv.find((arg) => arg.startsWith("--confirm-db="));
    const confirmDb = confirmArg ? confirmArg.slice("--confirm-db=".length).trim() : null;
    return { execute, confirmDb };
};

const resolveDeletionType = (doc) => {
    if (doc.deletion?.deletionType) {
        return doc.deletion.deletionType;
    }
    const statuses = [
        doc.deletion?.renderCleanupStatus,
        doc.deletion?.cloudflareCleanupStatus,
        doc.deletion?.githubCleanupStatus
    ];
    if (statuses.some((s) => s === "deleted" || s === "already_deleted")) {
        return "full_cleanup";
    }
    return "workspace_only";
};

const runMigration = async () => {
    const { execute, confirmDb } = parseArgs(process.argv.slice(2));
    const isDryRun = !execute;

    if (!process.env.MONGODB_URI) {
        console.error("[ERROR] MONGODB_URI is missing in backend/.env");
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 10000
    });

    const dbName = mongoose.connection.name;
    console.log(`[INFO] Connected to database: ${dbName}`);
    console.log(`[INFO] Mode: ${isDryRun ? "DRY-RUN (no changes will be written)" : "EXECUTE"}`);

    if (!isDryRun && confirmDb !== dbName) {
        console.error(
            `[ERROR] Refusing to execute migration without matching --confirm-db=${dbName}`
        );
        await mongoose.disconnect();
        process.exit(1);
    }

    const summary = {
        scanned: 0,
        eligible: 0,
        migrated: 0,
        alreadyArchived: 0,
        skippedIncomplete: 0,
        failed: 0
    };

    try {
        const deletedDocs = await Project.find({ status: "deleted" }).lean();
        summary.scanned = deletedDocs.length;

        for (const doc of deletedDocs) {
            const cleanupStatus = doc.deletion?.cleanupStatus || "idle";
            if (INELIGIBLE_CLEANUP_STATUSES.has(cleanupStatus)) {
                summary.skippedIncomplete += 1;
                console.log(
                    `[SKIP] ${doc._id} (${doc.name}) — cleanupStatus="${cleanupStatus}"`
                );
                continue;
            }

            summary.eligible += 1;

            const existingArchive = await DeletedProject.exists({
                originalProjectId: doc._id
            });
            if (existingArchive && isDryRun) {
                summary.alreadyArchived += 1;
                console.log(`[DRY-RUN] Already archived: ${doc._id} (${doc.name})`);
                continue;
            }

            const deletionType = resolveDeletionType(doc);
            const cleanupResults = {
                render: doc.deletion?.renderCleanupStatus || (doc.providers?.render?.serviceId ? "preserved" : "not_linked"),
                cloudflare: doc.deletion?.cloudflareCleanupStatus || (doc.providers?.cloudflare?.projectName ? "preserved" : "not_linked"),
                github: doc.deletion?.githubCleanupStatus || (doc.github?.repositoryId ? "preserved" : "not_linked")
            };

            if (isDryRun) {
                console.log(
                    `[DRY-RUN] Would migrate ${doc._id} (${doc.name}) deletionType="${deletionType}"`
                );
                continue;
            }

            try {
                const outcome = await archiveDeletedProject({
                    projectId: doc._id,
                    userId: doc.userId,
                    role: "admin",
                    deletionType,
                    cleanupResults,
                    cleanupStatus: cleanupStatus === "idle" ? "completed" : cleanupStatus,
                    lastCleanupError: doc.deletion?.lastCleanupError ?? null,
                    deletedAt: doc.deletedAt || doc.updatedAt || new Date()
                });

                if (outcome.alreadyArchived) {
                    summary.alreadyArchived += 1;
                    console.log(`[RECONCILED] ${doc._id} (${doc.name}) already had archive record`);
                } else {
                    summary.migrated += 1;
                    console.log(`[MIGRATED] ${doc._id} (${doc.name}) -> deleted_projects`);
                }
            } catch (error) {
                summary.failed += 1;
                console.error(`[FAILED] ${doc._id} (${doc.name}): ${error.message}`);
            }
        }

        console.log("\n=== Migration Summary ===");
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await mongoose.disconnect();
    }
};

const isMainModule =
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
    runMigration().catch((err) => {
        console.error("[FATAL]", err.message);
        process.exit(1);
    });
}

/**
 * READ-ONLY MongoDB diagnostic script for `projects` and `project_versions`.
 * Strictly disables autoIndex and performs NO writes, updates, deletes, or index changes.
 *
 * Usage:
 *   node scripts/inspectVersionSchema.js
 */

import "dotenv/config";
import mongoose from "mongoose";

const run = async () => {
    const mongoUri = process.env.MONGO_URI;
    if (!mongoUri) {
        console.error("ERROR: MONGO_URI is not set in backend/.env");
        process.exit(1);
    }

    await mongoose.connect(mongoUri, { autoIndex: false });
    const db = mongoose.connection.db;
    console.log(`Connected (READ-ONLY) to database: ${db.databaseName}`);

    const pvCol = db.collection("project_versions");
    const projectsCol = db.collection("projects");

    const [indexes, totalPv, flatCount, embeddedCount, pendingProjects] = await Promise.all([
        pvCol.indexes(),
        pvCol.countDocuments({}),
        pvCol.countDocuments({ versions: { $exists: false } }),
        pvCol.countDocuments({ versions: { $type: "array" } }),
        projectsCol
            .find({
                $or: [
                    { "sourceUpdate.status": { $in: ["processing", "db_pending", "failed"] } },
                    { "sourceUpdate.pendingCommitSha": { $ne: null } }
                ]
            })
            .project({
                name: 1,
                status: 1,
                latestVersionNumber: 1,
                latestVersionId: 1,
                "sourceUpdate.status": 1,
                "sourceUpdate.operationType": 1,
                "sourceUpdate.expectedVersionNumber": 1,
                "sourceUpdate.pendingCommitSha": 1,
                "sourceUpdate.lockExpiresAt": 1
            })
            .toArray()
    ]);

    console.log("\n=== project_versions INDEXES ===");
    for (const idx of indexes) {
        console.log(`  - ${idx.name}: ${JSON.stringify(idx.key)}${idx.unique ? " [UNIQUE]" : ""}`);
    }

    console.log("\n=== project_versions DOCUMENT COUNTS ===");
    console.log(`  Total documents:       ${totalPv}`);
    console.log(`  Flat (old schema):     ${flatCount}`);
    console.log(`  Embedded (new schema): ${embeddedCount}`);

    if (flatCount > 0) {
        console.log("\n[ACTION REQUIRED] Old flat documents detected. Run dry-run migration:");
        console.log("  node scripts/migrateProjectVersions.js --dry-run");
    }

    console.log("\n=== PROJECTS WITH PENDING / NON-IDLE sourceUpdate ===");
    console.log(`  Count: ${pendingProjects.length}`);
    for (const p of pendingProjects) {
        console.log(
            `  - ${p._id} (${p.name}): latestV=${p.latestVersionNumber || 0}, status=${p.sourceUpdate?.status}, opType=${p.sourceUpdate?.operationType || "null"}, hasPendingCommit=${Boolean(p.sourceUpdate?.pendingCommitSha)}`
        );
    }

    await mongoose.disconnect();
};

run().catch((err) => {
    console.error("Diagnostic failed:", err?.message || err);
    process.exit(1);
});

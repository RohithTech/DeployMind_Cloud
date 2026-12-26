/**
 * READ-ONLY diagnostic script identifying `project_versions` documents whose
 * parent project status is missing, archived, deleted, or mismatched.
 *
 * Strictly read-only (autoIndex: false). Never deletes or modifies any record.
 * Never imported by server.js.
 *
 * Usage:
 *   node scripts/inspectOrphanProjectVersions.js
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
    const deletedCol = db.collection("deleted_projects");

    const allHistoryDocs = await pvCol
        .find({}, { projection: { _id: 1, projectId: 1, userId: 1, totalVersions: 1, latestVersionNumber: 1, versions: 1 } })
        .toArray();

    const buckets = {
        active: [],
        archivedLegacy: [],
        deletedRetained: [],
        missingParent: [],
        ownershipMismatch: [],
        ambiguous: []
    };

    const countByProject = new Map();
    for (const doc of allHistoryDocs) {
        const key = String(doc.projectId);
        countByProject.set(key, (countByProject.get(key) || 0) + 1);
    }

    for (const doc of allHistoryDocs) {
        const projectIdKey = String(doc.projectId);
        if ((countByProject.get(projectIdKey) || 0) > 1) {
            buckets.ambiguous.push({ id: doc._id, projectId: doc.projectId, reason: "duplicate_history_doc" });
            continue;
        }

        const [project, deleted] = await Promise.all([
            projectsCol.findOne({ _id: doc.projectId }, { projection: { userId: 1, status: 1, name: 1 } }),
            deletedCol.findOne({ originalProjectId: doc.projectId }, { projection: { userId: 1, name: 1, deletedAt: 1 } })
        ]);

        if (project) {
            if (String(project.userId) !== String(doc.userId)) {
                buckets.ownershipMismatch.push({ id: doc._id, projectId: doc.projectId });
            } else if (project.status === "archived") {
                buckets.archivedLegacy.push({ id: doc._id, projectId: doc.projectId, name: project.name });
            } else {
                buckets.active.push({ id: doc._id, projectId: doc.projectId, name: project.name });
            }
        } else if (deleted) {
            buckets.deletedRetained.push({
                id: doc._id,
                projectId: doc.projectId,
                name: deleted.name,
                deletedAt: deleted.deletedAt
            });
        } else {
            buckets.missingParent.push({ id: doc._id, projectId: doc.projectId });
        }
    }

    console.log("\n=== ORPHAN PROJECT_VERSIONS CLASSIFICATION ===");
    console.log(`  Total history documents:      ${allHistoryDocs.length}`);
    console.log(`  Valid active project history: ${buckets.active.length}`);
    console.log(`  Valid archived legacy:        ${buckets.archivedLegacy.length}`);
    console.log(`  Deleted w/ retained history:  ${buckets.deletedRetained.length}`);
    console.log(`  Missing parent project:       ${buckets.missingParent.length}`);
    console.log(`  Ownership mismatches:         ${buckets.ownershipMismatch.length}`);
    console.log(`  Ambiguous / duplicates:       ${buckets.ambiguous.length}`);

    if (buckets.deletedRetained.length > 0) {
        console.log("\nDeleted projects with retained version history:");
        for (const item of buckets.deletedRetained) {
            console.log(`  - pv=${item.id}, projectId=${item.projectId} (${item.name})`);
        }
    }

    if (buckets.missingParent.length > 0) {
        console.log("\nHistory docs with missing parent (manual review required):");
        for (const item of buckets.missingParent) {
            console.log(`  - pv=${item.id}, projectId=${item.projectId}`);
        }
    }

    await mongoose.disconnect();
};

run().catch((err) => {
    console.error("Orphan inspection failed:", err?.message || err);
    process.exit(1);
});

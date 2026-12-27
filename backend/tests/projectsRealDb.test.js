import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import dotenv from "dotenv";
import mongoose from "mongoose";

import { Project } from "../models/project.model.js";
import { createProjectService } from "../services/project.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true });

/**
 * Real MongoDB integration test for Phase 4 repository metadata persistence.
 *
 * SAFETY GUARD:
 * - Runs ONLY when MONGODB_TEST_URI is explicitly set (in environment or backend/.env).
 * - Refuses to run unless the database name ends with "_test" (never touches deploymind).
 *
 * To execute against an isolated disposable MongoDB database:
 *   $env:MONGODB_TEST_URI="mongodb://127.0.0.1:27017/deploymind_phase4_test"
 *   node --test tests/projectsRealDb.test.js
 */
const testUri = process.env.MONGODB_TEST_URI ? process.env.MONGODB_TEST_URI.trim() : "";

const extractDbNameFromUri = (uri) => {
    const match = uri.match(/\/([^/?]+)(\?|$)/);
    return match ? match[1] : "";
};

test(
    "Real MongoDB integration: reproduces PathNotViable on github:null and verifies fixed persistence",
    {
        skip: !testUri
            ? "MONGODB_TEST_URI is not configured. Skipping real MongoDB integration test to protect production deploymind DB."
            : false
    },
    async () => {
        const dbName = extractDbNameFromUri(testUri);
        assert.ok(
            dbName && dbName.endsWith("_test"),
            `Refusing to run integration tests against non-test database "${dbName}". Database name must end with "_test".`
        );

        const conn = await mongoose.createConnection(testUri, {
            serverSelectionTimeoutMS: 5000
        }).asPromise();

        try {
            const TestProject = conn.models.Project || conn.model("Project", Project.schema);
            await TestProject.init();
            await TestProject.deleteMany({});

            const svc = createProjectService({ ProjectModel: TestProject });
            const ownerId = String(new mongoose.Types.ObjectId());

            // 1. Reserve Project (schema defaults github to an embedded object)
            const reserved = await svc.reserveProjectForUploadOrDeploy({
                userId: ownerId,
                name: "deploymind-upload-test-01",
                visibility: "public"
            });

            // Simulate a legacy document where `github` was explicitly stored as null
            await TestProject.collection.updateOne(
                { _id: new mongoose.Types.ObjectId(reserved.project.id) },
                { $set: { github: null } }
            );

            // 2. Confirm raw dot-notation update into github: null fails with real MongoDB code 28
            await assert.rejects(
                () => TestProject.findOneAndUpdate(
                    { _id: new mongoose.Types.ObjectId(reserved.project.id) },
                    { $set: { "github.repositoryId": 1503296030 } },
                    { returnDocument: "after", runValidators: true }
                ).lean(),
                (err) => err.code === 28 && /PathNotViable|Cannot create field 'repositoryId'/.test(err.message)
            );

            // 3. Fixed persistGitHubRepository succeeds on real MongoDB
            const persisted = await svc.persistGitHubRepository({
                projectId: reserved.project.id,
                userId: ownerId,
                repoResult: {
                    repositoryId: 1503296030,
                    owner: "DeployMindCloud",
                    name: "deploymind-upload-test-01",
                    url: "https://github.com/DeployMindCloud/deploymind-upload-test-01",
                    defaultBranch: "main",
                    visibility: "public"
                },
                status: "repo_created"
            });
            assert.equal(persisted.github.repositoryId, 1503296030);
            assert.equal(persisted.github.owner, "DeployMindCloud");
            assert.equal(persisted.github.defaultBranch, "main");
            assert.equal(persisted.status, "repo_created");

            // 4. Fixed persistGitHubCommit saves commitSha and marks active
            const committed = await svc.persistGitHubCommit({
                projectId: reserved.project.id,
                userId: ownerId,
                commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
                defaultBranch: "main",
                status: "active"
            });
            assert.equal(committed.github.lastCommitSha, "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678");
            assert.equal(committed.status, "active");

            // 5. Fixed Render & Cloudflare persistence succeed from null values
            const withRender = await svc.persistRenderProvider({
                projectId: reserved.project.id,
                userId: ownerId,
                serviceId: "srv-realdb1",
                serviceName: "deploymind-upload-test-01",
                liveUrl: "https://deploymind-upload-test-01.onrender.com"
            });
            assert.equal(withRender.providers.render.serviceId, "srv-realdb1");

            const withCf = await svc.persistCloudflareProvider({
                projectId: reserved.project.id,
                userId: ownerId,
                cfProjectId: "cf-realdb1",
                cfProjectName: "deploymind-upload-test-01",
                liveUrl: "https://deploymind-upload-test-01.pages.dev"
            });
            assert.equal(withCf.providers.render.serviceId, "srv-realdb1");
            assert.equal(withCf.providers.cloudflare.projectId, "cf-realdb1");

            // 6. Duplicate github.repositoryId across projects is still blocked by unique partial index
            const other = await svc.reserveProjectForUploadOrDeploy({
                userId: String(new mongoose.Types.ObjectId()),
                name: "other-user-proj",
                visibility: "private"
            });
            await assert.rejects(
                () => svc.persistGitHubRepository({
                    projectId: other.project.id,
                    userId: other.project.userId,
                    repoResult: {
                        repositoryId: 1503296030,
                        owner: "DeployMindCloud",
                        name: "other-user-proj",
                        url: "https://github.com/DeployMindCloud/other-user-proj",
                        defaultBranch: "main",
                        visibility: "private"
                    }
                }),
                (err) => err.status === 409 && err.code === "DUPLICATE_GITHUB_REPOSITORY"
            );

            // Cleanup disposable test DB collection
            await TestProject.deleteMany({});
        } finally {
            await conn.close();
        }
    }
);

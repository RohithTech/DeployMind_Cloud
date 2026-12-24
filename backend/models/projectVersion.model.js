import mongoose from "mongoose";

import { PACKAGE_MANAGERS, PROJECT_TYPES } from "./project.model.js";

export const VERSION_SOURCES = Object.freeze([
    "initial_upload",
    "updated_upload",
    "baseline",
    "rollback"
]);

// Safe threshold below MongoDB's 16 MiB BSON document limit (default 14 MiB),
// leaving 2 MiB headroom for recovery metadata and final entry growth.
export const MAX_VERSION_HISTORY_BYTES =
    Number(process.env.MAX_VERSION_HISTORY_BYTES) > 0
        ? Math.min(Number(process.env.MAX_VERSION_HISTORY_BYTES), 15 * 1024 * 1024)
        : 14 * 1024 * 1024;

const sanitizeSerializedVersionDoc = (_doc, ret) => {
    delete ret.__v;
    return ret;
};

const versionBuildConfigSchema = new mongoose.Schema(
    {
        buildCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: 256
        },
        installCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: 256
        },
        startCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: 256
        },
        outputDir: {
            type: String,
            default: null,
            trim: true,
            maxlength: 256
        },
        rootDirectory: {
            type: String,
            default: null,
            trim: true,
            maxlength: 256
        },
        packageManager: {
            type: String,
            enum: {
                values: [...PACKAGE_MANAGERS, null],
                message: "Invalid packageManager."
            },
            default: null
        },
        runtimeVersion: {
            type: String,
            default: null,
            trim: true,
            maxlength: 64
        }
    },
    { _id: false }
);

/**
 * Immutable embedded subdocument representing ONE source version inside
 * a project's single parent `project_versions` history document.
 *
 * NOTE: `projects.latestVersionId` and `restoredFromVersionId` reference
 * the embedded `VersionEntrySchema._id` (NOT the parent document `_id`).
 */
export const versionEntrySchema = new mongoose.Schema(
    {
        versionNumber: {
            type: Number,
            required: [true, "versionNumber is required."],
            min: [1, "versionNumber must be at least 1."],
            validate: {
                validator: (value) => Number.isInteger(value) && value >= 1,
                message: "versionNumber must be a positive integer."
            }
        },
        repositoryId: {
            type: Number,
            required: [true, "repositoryId is required."],
            validate: {
                validator: (value) => Number.isInteger(value) && value > 0,
                message: "repositoryId must be a positive integer."
            }
        },
        commitSha: {
            type: String,
            required: [true, "commitSha is required."],
            trim: true,
            maxlength: [64, "commitSha must not exceed 64 characters."]
        },
        previousCommitSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: [64, "previousCommitSha must not exceed 64 characters."]
        },
        treeSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: [64, "treeSha must not exceed 64 characters."]
        },
        branch: {
            type: String,
            required: [true, "branch is required."],
            trim: true,
            default: "main",
            maxlength: [120, "branch must not exceed 120 characters."]
        },
        source: {
            type: String,
            enum: {
                values: VERSION_SOURCES,
                message: "Invalid version source."
            },
            required: [true, "source is required."]
        },
        restoredFromVersionId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null
        },
        versionMessage: {
            type: String,
            default: null,
            trim: true,
            maxlength: [240, "versionMessage must not exceed 240 characters."]
        },
        uploadedZipFilename: {
            type: String,
            default: null,
            trim: true,
            maxlength: [200, "uploadedZipFilename must not exceed 200 characters."]
        },
        uploadedFilesCount: {
            type: Number,
            default: null,
            min: [0, "uploadedFilesCount cannot be negative."]
        },
        detectedFramework: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "detectedFramework must not exceed 100 characters."]
        },
        language: {
            type: String,
            default: null,
            trim: true,
            maxlength: [60, "language must not exceed 60 characters."]
        },
        projectType: {
            type: String,
            enum: {
                values: [...PROJECT_TYPES, null],
                message: "Invalid projectType."
            },
            default: null
        },
        buildConfig: {
            type: versionBuildConfigSchema,
            default: () => ({})
        },
        capturedAt: {
            type: Date,
            default: null
        },
        createdAt: {
            type: Date,
            default: Date.now
        }
    },
    { _id: true }
);

/**
 * Parent version-history document: EXACTLY ONE document per project
 * inside the `project_versions` collection.
 */
const projectVersionHistorySchema = new mongoose.Schema(
    {
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: [true, "projectId is required."]
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "userId is required."]
        },
        repositoryId: {
            type: Number,
            required: [true, "repositoryId is required."],
            validate: {
                validator: (value) => Number.isInteger(value) && value > 0,
                message: "repositoryId must be a positive integer."
            }
        },
        latestVersionNumber: {
            type: Number,
            default: 0,
            min: [0, "latestVersionNumber cannot be negative."]
        },
        totalVersions: {
            type: Number,
            default: 0,
            min: [0, "totalVersions cannot be negative."]
        },
        versions: {
            type: [versionEntrySchema],
            default: () => []
        }
    },
    {
        collection: "project_versions",
        timestamps: true,
        autoIndex: false, // Never auto-create unique projectId index against unmigrated flat collections
        toJSON: { transform: sanitizeSerializedVersionDoc },
        toObject: { transform: sanitizeSerializedVersionDoc }
    }
);

// Enforce exactly one parent version-history document per project
// (created explicitly after migration via cutover step, never via syncIndexes).
projectVersionHistorySchema.index(
    { projectId: 1 },
    { unique: true, name: "uniq_project_version_history" }
);

// Supports user-scoped version-history lookups and admin auditing
projectVersionHistorySchema.index(
    { userId: 1, updatedAt: -1 },
    { name: "idx_user_version_history_updated" }
);

export const ProjectVersion =
    mongoose.models.ProjectVersion ||
    mongoose.model("ProjectVersion", projectVersionHistorySchema);

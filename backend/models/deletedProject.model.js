import mongoose from "mongoose";

import {
    PROJECT_VISIBILITIES,
    PROJECT_TYPES,
    CLEANUP_STATUSES,
    RESOURCE_CLEANUP_STATUSES
} from "./project.model.js";

export const DELETION_TYPES = Object.freeze([
    "workspace_only",
    "full_cleanup",
    "abandoned_cleanup"
]);

const sanitizeSerializedDeletedProject = (_doc, ret) => {
    delete ret.__v;
    return ret;
};

const githubSnapshotSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: Number,
            default: null
        },
        owner: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        name: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        repositoryUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        defaultBranch: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        lastCommitSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: 64
        }
    },
    { _id: false }
);

const renderSnapshotSchema = new mongoose.Schema(
    {
        serviceId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        serviceName: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        liveUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        }
    },
    { _id: false }
);

const cloudflareSnapshotSchema = new mongoose.Schema(
    {
        projectId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        projectName: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        liveUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        }
    },
    { _id: false }
);

const providerSnapshotsSchema = new mongoose.Schema(
    {
        render: {
            type: renderSnapshotSchema,
            default: null
        },
        cloudflare: {
            type: cloudflareSnapshotSchema,
            default: null
        }
    },
    { _id: false }
);

const deletedProjectSchema = new mongoose.Schema(
    {
        originalProjectId: {
            type: mongoose.Schema.Types.ObjectId,
            required: [true, "originalProjectId is required."]
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "userId is required."]
        },
        name: {
            type: String,
            required: [true, "Project name is required."],
            trim: true,
            maxlength: 100
        },
        slug: {
            type: String,
            required: [true, "Project slug is required."],
            trim: true,
            lowercase: true,
            maxlength: 100
        },
        description: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        visibility: {
            type: String,
            enum: {
                values: PROJECT_VISIBILITIES,
                message: "Visibility must be either 'public' or 'private'."
            },
            default: "private"
        },
        detectedFramework: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        language: {
            type: String,
            default: null,
            trim: true,
            maxlength: 60
        },
        projectType: {
            type: String,
            enum: {
                values: [...PROJECT_TYPES, null],
                message: "Invalid projectType."
            },
            default: null
        },
        githubSnapshot: {
            type: githubSnapshotSchema,
            default: null
        },
        providerSnapshots: {
            type: providerSnapshotsSchema,
            default: () => ({ render: null, cloudflare: null })
        },
        deletionType: {
            type: String,
            enum: {
                values: DELETION_TYPES,
                message: "Invalid deletionType."
            },
            required: [true, "deletionType is required."],
            default: "workspace_only"
        },
        deletedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        deletedAt: {
            type: Date,
            required: [true, "deletedAt is required."],
            default: Date.now
        },
        originalCreatedAt: {
            type: Date,
            default: null
        },
        originalUpdatedAt: {
            type: Date,
            default: null
        },
        cleanupStatus: {
            type: String,
            enum: {
                values: CLEANUP_STATUSES,
                message: "Invalid cleanupStatus."
            },
            default: "completed"
        },
        renderCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid renderCleanupStatus."
            },
            default: "not_requested"
        },
        cloudflareCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid cloudflareCleanupStatus."
            },
            default: "not_requested"
        },
        githubCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid githubCleanupStatus."
            },
            default: "not_requested"
        },
        cleanupCompletedAt: {
            type: Date,
            default: null
        },
        lastCleanupError: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        versionSummary: {
            type: new mongoose.Schema(
                {
                    totalVersions: {
                        type: Number,
                        default: 0,
                        min: 0
                    },
                    latestVersionNumber: {
                        type: Number,
                        default: 0,
                        min: 0
                    },
                    latestVersionCreatedAt: {
                        type: Date,
                        default: null
                    },
                    versionHistoryRemovedAt: {
                        type: Date,
                        default: null
                    }
                },
                { _id: false }
            ),
            default: null
        }
    },
    {
        collection: "deleted_projects",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedDeletedProject },
        toObject: { transform: sanitizeSerializedDeletedProject }
    }
);

// Prevent duplicate archival records for the same original project.
deletedProjectSchema.index(
    { originalProjectId: 1 },
    { unique: true, name: "uniq_original_project_id" }
);

// Efficient user-scoped deletion history queries sorted newest first.
deletedProjectSchema.index(
    { userId: 1, deletedAt: -1 },
    { name: "idx_deleted_user_deleted_at" }
);

// Admin/global deletion timeline queries (no TTL index — history is retained).
deletedProjectSchema.index(
    { deletedAt: -1 },
    { name: "idx_deleted_at" }
);

export const DeletedProject =
    mongoose.models.DeletedProject ||
    mongoose.model("DeletedProject", deletedProjectSchema);

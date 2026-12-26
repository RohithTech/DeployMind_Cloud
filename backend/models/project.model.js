import mongoose from "mongoose";

export const PROJECT_VISIBILITIES = Object.freeze(["public", "private"]);
export const PROJECT_TYPES = Object.freeze(["static", "ssr", "backend", "fullstack", "other"]);
export const PROJECT_STATUSES = Object.freeze([
    "active",
    "repo_created",
    "upload_failed",
    "archived",
    "deleted"
]);
export const NON_DELETED_PROJECT_STATUSES = Object.freeze([
    "active",
    "repo_created",
    "upload_failed",
    "archived"
]);
export const PACKAGE_MANAGERS = Object.freeze(["npm", "yarn", "pnpm", "bun", "none"]);
export const CLEANUP_STATUSES = Object.freeze([
    "idle",
    "pending",
    "processing",
    "partially_completed",
    "completed",
    "failed",
    "uncertain"
]);
export const RESOURCE_CLEANUP_STATUSES = Object.freeze([
    "not_requested",
    "not_linked",
    "pending",
    "processing",
    "deleted",
    "already_deleted",
    "failed",
    "uncertain",
    "preserved"
]);

const SLUG_FORMAT_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;

export const normalizeProjectSlug = (rawName) => {
    if (typeof rawName !== "string") {
        return "";
    }

    return rawName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 100)
        .replace(/-+$/g, "");
};

const sanitizeSerializedProject = (_doc, ret) => {
    delete ret.__v;
    return ret;
};

const buildConfigSchema = new mongoose.Schema(
    {
        buildCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: [256, "buildCommand must not exceed 256 characters."]
        },
        installCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: [256, "installCommand must not exceed 256 characters."]
        },
        startCommand: {
            type: String,
            default: null,
            trim: true,
            maxlength: [256, "startCommand must not exceed 256 characters."]
        },
        outputDir: {
            type: String,
            default: null,
            trim: true,
            maxlength: [256, "outputDir must not exceed 256 characters."]
        },
        rootDirectory: {
            type: String,
            default: null,
            trim: true,
            maxlength: [256, "rootDirectory must not exceed 256 characters."]
        },
        packageManager: {
            type: String,
            enum: {
                values: [...PACKAGE_MANAGERS, null],
                message: "packageManager must be one of npm, yarn, pnpm, bun, none, or null."
            },
            default: null
        },
        runtimeVersion: {
            type: String,
            default: null,
            trim: true,
            maxlength: [64, "runtimeVersion must not exceed 64 characters."]
        }
    },
    { _id: false }
);

const githubInfoSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: Number,
            default: null,
            validate: {
                validator: (value) => value === null || value === undefined || (Number.isInteger(value) && value > 0),
                message: "github.repositoryId must be a positive integer."
            }
        },
        owner: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "github.owner must not exceed 100 characters."]
        },
        name: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "github.name must not exceed 100 characters."]
        },
        repositoryUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: [500, "github.repositoryUrl must not exceed 500 characters."]
        },
        defaultBranch: {
            type: String,
            default: "main",
            trim: true,
            maxlength: [120, "github.defaultBranch must not exceed 120 characters."]
        },
        lastCommitSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: [64, "github.lastCommitSha must not exceed 64 characters."]
        }
    },
    { _id: false }
);

const renderProviderSchema = new mongoose.Schema(
    {
        serviceId: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "providers.render.serviceId must not exceed 100 characters."]
        },
        serviceName: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "providers.render.serviceName must not exceed 100 characters."]
        },
        liveUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: [500, "providers.render.liveUrl must not exceed 500 characters."]
        }
    },
    { _id: false }
);

const cloudflareProviderSchema = new mongoose.Schema(
    {
        projectId: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "providers.cloudflare.projectId must not exceed 100 characters."]
        },
        projectName: {
            type: String,
            default: null,
            trim: true,
            maxlength: [100, "providers.cloudflare.projectName must not exceed 100 characters."]
        },
        liveUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: [500, "providers.cloudflare.liveUrl must not exceed 500 characters."]
        }
    },
    { _id: false }
);

const providersSchema = new mongoose.Schema(
    {
        render: {
            type: renderProviderSchema,
            default: () => ({})
        },
        cloudflare: {
            type: cloudflareProviderSchema,
            default: () => ({})
        }
    },
    { _id: false }
);

const deletionCleanupSchema = new mongoose.Schema(
    {
        deletionRequestedAt: {
            type: Date,
            default: null
        },
        deletionRequestedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        operationId: {
            type: String,
            default: null,
            trim: true,
            maxlength: [80, "operationId must not exceed 80 characters."]
        },
        lockExpiresAt: {
            type: Date,
            default: null
        },
        deletionType: {
            type: String,
            enum: {
                values: ["workspace_only", "full_cleanup", "abandoned_cleanup", null],
                message: "Invalid deletionType."
            },
            default: null
        },
        archivedSnapshot: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        cleanupStatus: {
            type: String,
            enum: {
                values: CLEANUP_STATUSES,
                message: "Invalid cleanup status."
            },
            default: "idle"
        },
        renderCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid Render cleanup status."
            },
            default: "not_requested"
        },
        cloudflareCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid Cloudflare cleanup status."
            },
            default: "not_requested"
        },
        githubCleanupStatus: {
            type: String,
            enum: {
                values: RESOURCE_CLEANUP_STATUSES,
                message: "Invalid GitHub cleanup status."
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
            maxlength: [500, "lastCleanupError must not exceed 500 characters."]
        }
    },
    { _id: false }
);

const projectSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "userId is required."],
            validate: {
                validator: (value) => mongoose.isValidObjectId(value),
                message: "userId must be a valid ObjectId."
            }
        },
        name: {
            type: String,
            required: [true, "Project name is required."],
            trim: true,
            minlength: [1, "Project name must be at least 1 character long."],
            maxlength: [100, "Project name must not exceed 100 characters."]
        },
        slug: {
            type: String,
            required: [true, "Project slug is required."],
            trim: true,
            lowercase: true,
            minlength: [1, "Project slug must be at least 1 character long."],
            maxlength: [100, "Project slug must not exceed 100 characters."],
            validate: {
                validator: (value) => typeof value === "string" && SLUG_FORMAT_REGEX.test(value),
                message: "Project slug must contain lowercase letters, numbers, or hyphens."
            }
        },
        description: {
            type: String,
            default: null,
            trim: true,
            maxlength: [500, "Description must not exceed 500 characters."]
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
                message: "projectType must be one of static, ssr, backend, fullstack, other, or null."
            },
            default: null
        },
        buildConfig: {
            type: buildConfigSchema,
            default: () => ({})
        },
        github: {
            type: githubInfoSchema,
            default: () => ({})
        },
        providers: {
            type: providersSchema,
            default: () => ({})
        },
        status: {
            type: String,
            enum: {
                values: PROJECT_STATUSES,
                message: "Invalid project status."
            },
            default: "active"
        },
        archivedAt: {
            type: Date,
            default: null
        },
        archivedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        isPinned: {
            type: Boolean,
            default: false
        },
        pinnedAt: {
            type: Date,
            default: null
        },
        latestVersionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ProjectVersion",
            default: null
        },
        latestVersionNumber: {
            type: Number,
            default: 0,
            min: [0, "latestVersionNumber cannot be negative."]
        },
        sourceUpdate: {
            status: {
                type: String,
                enum: ["idle", "processing", "db_pending", "failed"],
                default: "idle"
            },
            operationId: {
                type: String,
                default: null,
                trim: true,
                maxlength: 80
            },
            lockExpiresAt: {
                type: Date,
                default: null
            },
            pendingCommitSha: {
                type: String,
                default: null,
                trim: true,
                maxlength: 64
            },
            pendingTreeSha: {
                type: String,
                default: null,
                trim: true,
                maxlength: 64
            },
            expectedCommitSha: {
                type: String,
                default: null,
                trim: true,
                maxlength: 64
            },
            expectedVersionNumber: {
                type: Number,
                default: null
            },
            operationType: {
                type: String,
                enum: ["upload", "rollback", null],
                default: null
            },
            targetVersionId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "ProjectVersion",
                default: null
            },
            targetVersionNumber: {
                type: Number,
                default: null
            },
            lastError: {
                type: String,
                default: null,
                trim: true,
                maxlength: 500
            }
        },
        deploymentSettings: {
            autoDeploy: {
                enabled: {
                    type: Boolean,
                    default: false
                },
                providers: {
                    type: [String],
                    enum: ["render", "cloudflare"],
                    default: () => []
                },
                updatedAt: {
                    type: Date,
                    default: null
                }
            }
        },
        deletion: {
            type: deletionCleanupSchema,
            default: () => ({})
        },
        deletedAt: {
            type: Date,
            default: null
        }
    },
    {
        collection: "projects",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedProject },
        toObject: { transform: sanitizeSerializedProject }
    }
);

// Compound unique index: prevents duplicate active/non-deleted projects with the same slug per user.
// Soft-deleted projects do not block re-creating a new project with the same slug.
// The userId leading prefix also serves single-field userId queries without a redundant index.
projectSchema.index(
    { userId: 1, slug: 1 },
    {
        unique: true,
        partialFilterExpression: { status: { $in: [...NON_DELETED_PROJECT_STATUSES] } },
        name: "uniq_user_active_slug"
    }
);

// Paginated user project listings sorted by creation date.
projectSchema.index(
    { userId: 1, createdAt: -1 },
    { name: "idx_user_created_at" }
);

// Pinned-first paginated user project listings.
projectSchema.index(
    { userId: 1, isPinned: -1, pinnedAt: -1, createdAt: -1 },
    { name: "idx_user_pinned_created_at" }
);

// Partial unique indexes for optional external resource identities.
// Applies across all records (including soft-deleted) so two projects never claim the same external resource.
projectSchema.index(
    { "github.repositoryId": 1 },
    {
        unique: true,
        partialFilterExpression: { "github.repositoryId": { $type: "number" } },
        name: "uniq_github_repository_id"
    }
);

projectSchema.index(
    { "providers.render.serviceId": 1 },
    {
        unique: true,
        partialFilterExpression: { "providers.render.serviceId": { $type: "string" } },
        name: "uniq_render_service_id"
    }
);

projectSchema.index(
    { "providers.cloudflare.projectName": 1 },
    {
        unique: true,
        partialFilterExpression: { "providers.cloudflare.projectName": { $type: "string" } },
        name: "uniq_cloudflare_project_name"
    }
);

projectSchema.index(
    { "providers.cloudflare.projectId": 1 },
    {
        unique: true,
        partialFilterExpression: { "providers.cloudflare.projectId": { $type: "string" } },
        name: "uniq_cloudflare_project_id"
    }
);

export const Project = mongoose.models.Project || mongoose.model("Project", projectSchema);

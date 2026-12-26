import mongoose from "mongoose";

export const DEPLOYMENT_PROVIDERS = Object.freeze(["render", "cloudflare"]);
export const DEPLOYMENT_STATUSES = Object.freeze([
    "pending_enqueue",
    "queued",
    "preparing",
    "deploying",
    "building",
    "live",
    "failed",
    "cancelled",
    "recovery_required"
]);
export const ACTIVE_DEPLOYMENT_STATUSES = Object.freeze([
    "pending_enqueue",
    "queued",
    "preparing",
    "deploying",
    "building",
    "recovery_required"
]);
export const TERMINAL_DEPLOYMENT_STATUSES = Object.freeze([
    "live",
    "failed",
    "cancelled"
]);
export const DEPLOYMENT_QUEUE_STATES = Object.freeze([
    "none",
    "pending_enqueue",
    "queued",
    "recovery_required"
]);

export const VALID_DEPLOYMENT_TRANSITIONS = Object.freeze({
    pending_enqueue: ["queued", "recovery_required", "failed", "cancelled"],
    queued: ["preparing", "recovery_required", "failed", "cancelled"],
    preparing: ["deploying", "building", "recovery_required", "failed", "cancelled"],
    deploying: ["building", "live", "recovery_required", "failed", "cancelled"],
    building: ["live", "recovery_required", "failed", "cancelled"],
    recovery_required: ["queued", "preparing", "deploying", "building", "live", "failed", "cancelled"],
    live: [],
    failed: [],
    cancelled: []
});

export const canTransitionDeploymentStatus = (fromStatus, toStatus) => {
    const allowed = VALID_DEPLOYMENT_TRANSITIONS[fromStatus];
    return Array.isArray(allowed) && allowed.includes(toStatus);
};

const deploymentBuildConfigSnapshotSchema = new mongoose.Schema(
    {
        detectedFramework: {
            type: String,
            default: null,
            trim: true,
            maxlength: 100
        },
        projectType: {
            type: String,
            default: null,
            trim: true,
            maxlength: 60
        },
        language: {
            type: String,
            default: null,
            trim: true,
            maxlength: 60
        },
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
            default: null,
            trim: true,
            maxlength: 32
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

const deploymentSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: true
        },
        versionId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null
        },
        versionNumber: {
            type: Number,
            default: null,
            min: 1
        },
        provider: {
            type: String,
            enum: DEPLOYMENT_PROVIDERS,
            required: true
        },
        buildConfigSnapshot: {
            type: deploymentBuildConfigSnapshotSchema,
            default: () => ({})
        },
        status: {
            type: String,
            enum: DEPLOYMENT_STATUSES,
            default: "pending_enqueue"
        },
        providerStatus: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        queueState: {
            type: String,
            enum: DEPLOYMENT_QUEUE_STATES,
            default: "pending_enqueue"
        },
        jobId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        operationId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        executionId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        workerId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        lockExpiresAt: {
            type: Date,
            default: null
        },
        lastHeartbeatAt: {
            type: Date,
            default: null
        },
        cancellationRequestedAt: {
            type: Date,
            default: null
        },
        providerServiceId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        providerDeploymentId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        commitSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: 64
        },
        liveUrl: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        progress: {
            type: Number,
            default: 0,
            min: 0,
            max: 100
        },
        processingStage: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        attemptCount: {
            type: Number,
            default: 0,
            min: 0
        },
        errorCode: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        lastError: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        recoveryRequired: {
            type: Boolean,
            default: false
        },
        recoveryReason: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        queuedAt: {
            type: Date,
            default: null
        },
        startedAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        },
        durationMs: {
            type: Number,
            default: null,
            min: 0
        }
    },
    {
        collection: "deployments",
        timestamps: true
    }
);

deploymentSchema.index({ userId: 1, status: 1, createdAt: -1 });
deploymentSchema.index({ projectId: 1, createdAt: -1 });
deploymentSchema.index(
    { jobId: 1 },
    { unique: true, partialFilterExpression: { jobId: { $type: "string" } } }
);
deploymentSchema.index({ provider: 1, providerDeploymentId: 1 }, { sparse: true });
deploymentSchema.index({ queueState: 1, updatedAt: 1 });
deploymentSchema.index({ status: 1, lockExpiresAt: 1 });
deploymentSchema.index(
    { projectId: 1, provider: 1 },
    {
        unique: true,
        partialFilterExpression: {
            status: { $in: [...ACTIVE_DEPLOYMENT_STATUSES] }
        },
        name: "uniq_active_project_provider_deployment"
    }
);

export const Deployment =
    mongoose.models.Deployment ||
    mongoose.model("Deployment", deploymentSchema);

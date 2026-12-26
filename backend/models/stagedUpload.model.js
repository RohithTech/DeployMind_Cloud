import mongoose from "mongoose";

const stagedUploadSchema = new mongoose.Schema(
    {
        uploadId: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            maxlength: 80
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        originalFilename: {
            type: String,
            required: true,
            trim: true,
            maxlength: 255
        },
        zipSize: {
            type: Number,
            required: true,
            min: 0
        },
        extractedSize: {
            type: Number,
            default: 0,
            min: 0
        },
        eligibleFileCount: {
            type: Number,
            default: 0,
            min: 0
        },
        ignoredFileCount: {
            type: Number,
            default: 0,
            min: 0
        },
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
        validatedBuildConfig: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        integrityDigest: {
            type: String,
            required: true,
            trim: true,
            maxlength: 64
        },
        extractedDigest: {
            type: String,
            required: true,
            trim: true,
            maxlength: 64
        },
        internalStorageKey: {
            type: String,
            required: true,
            trim: true,
            maxlength: 80
        },
        projectRootRelative: {
            type: String,
            default: ".",
            trim: true,
            maxlength: 2000
        },
        zipFilename: {
            type: String,
            required: true,
            trim: true,
            maxlength: 255
        },
        status: {
            type: String,
            enum: [
                "uploaded",
                "analysis_queued",
                "analyzing",
                "analysis_failed",
                "processing",
                "ready",
                "repository_queued",
                "consuming",
                "retryable_failed",
                "consumed",
                "failed",
                "expired",
                "cancelled"
            ],
            default: "processing"
        },
        analysisJobId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        repositoryJobId: {
            type: String,
            default: null,
            trim: true,
            maxlength: 120
        },
        processingStage: {
            type: String,
            default: null,
            trim: true,
            maxlength: 80
        },
        processingProgress: {
            type: Number,
            default: 0,
            min: 0,
            max: 100
        },
        attemptCount: {
            type: Number,
            default: 0,
            min: 0
        },
        processingStartedAt: {
            type: Date,
            default: null
        },
        processingCompletedAt: {
            type: Date,
            default: null
        },
        lastProgressAt: {
            type: Date,
            default: null
        },
        queueState: {
            type: String,
            enum: [
                "none",
                "analysis_pending_enqueue",
                "analysis_queued",
                "repository_pending_enqueue",
                "repository_queued",
                "recovery_required"
            ],
            default: "none"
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
        expiresAt: {
            type: Date,
            default: null
        },
        consumedAt: {
            type: Date,
            default: null
        },
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            default: null
        },
        retryToken: {
            type: String,
            default: null,
            trim: true,
            maxlength: 4000
        },
        commitSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: 64
        },
        treeSha: {
            type: String,
            default: null,
            trim: true,
            maxlength: 64
        },
        resultSnapshot: {
            type: mongoose.Schema.Types.Mixed,
            default: null
        },
        lastError: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        }
    },
    {
        collection: "staged_uploads",
        timestamps: true,
        toJSON: {
            transform: (_doc, ret) => {
                delete ret._id;
                delete ret.__v;
                delete ret.integrityDigest;
                delete ret.extractedDigest;
                delete ret.internalStorageKey;
                delete ret.projectRootRelative;
                delete ret.zipFilename;
                delete ret.retryToken;
                delete ret.resultSnapshot;
                return ret;
            }
        }
    }
);

stagedUploadSchema.index({ userId: 1, status: 1, createdAt: -1 });
stagedUploadSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
stagedUploadSchema.index({ status: 1, lockExpiresAt: 1 });
stagedUploadSchema.index({ analysisJobId: 1 }, { sparse: true });
stagedUploadSchema.index({ repositoryJobId: 1 }, { sparse: true });
stagedUploadSchema.index({ queueState: 1, updatedAt: 1 });

export const StagedUpload =
    mongoose.models.StagedUpload ||
    mongoose.model("StagedUpload", stagedUploadSchema);

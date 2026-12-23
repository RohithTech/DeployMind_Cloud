import mongoose from "mongoose";

const sanitizeSerializedRefreshToken = (_doc, ret) => {
    delete ret.tokenHash;
    delete ret.__v;
    return ret;
};

const refreshTokenSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "userId is required."]
        },
        tokenHash: {
            type: String,
            required: [true, "tokenHash is required."],
            select: false
        },
        sessionId: {
            type: String,
            required: [true, "sessionId is required."],
            trim: true
        },
        tokenFamilyId: {
            type: String,
            required: [true, "tokenFamilyId is required."],
            trim: true
        },
        userAgent: {
            type: String,
            default: null,
            maxlength: 512
        },
        ipAddress: {
            type: String,
            default: null,
            maxlength: 128
        },
        expiresAt: {
            type: Date,
            required: [true, "expiresAt is required."]
        },
        revokedAt: {
            type: Date,
            default: null
        },
        replacedByTokenId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "RefreshToken",
            default: null
        }
    },
    {
        collection: "refresh_tokens",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedRefreshToken },
        toObject: { transform: sanitizeSerializedRefreshToken }
    }
);

refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ userId: 1, revokedAt: 1 });
refreshTokenSchema.index({ tokenFamilyId: 1 });
refreshTokenSchema.index({ sessionId: 1, userId: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken =
    mongoose.models.RefreshToken || mongoose.model("RefreshToken", refreshTokenSchema);

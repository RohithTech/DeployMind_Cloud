import mongoose from "mongoose";

const sanitizeSerializedResetToken = (_doc, ret) => {
    delete ret.tokenHash;
    delete ret.__v;
    return ret;
};

const passwordResetTokenSchema = new mongoose.Schema(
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
        expiresAt: {
            type: Date,
            required: [true, "expiresAt is required."]
        }
    },
    {
        collection: "password_reset_tokens",
        timestamps: true,
        toJSON: { transform: sanitizeSerializedResetToken },
        toObject: { transform: sanitizeSerializedResetToken }
    }
);

passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true });
passwordResetTokenSchema.index({ userId: 1 });
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PasswordResetToken =
    mongoose.models.PasswordResetToken ||
    mongoose.model("PasswordResetToken", passwordResetTokenSchema);

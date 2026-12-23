import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { User, USER_ROLES, USER_STATUSES } from "../models/user.model.js";
import { RefreshToken } from "../models/refreshToken.model.js";
import {
    BCRYPT_MAX_PASSWORD_BYTES,
    validateChangePasswordInput,
    validateLoginInput,
    validatePasswordStrength,
    validateProfileUpdateInput,
    validateRegistrationInput
} from "../utils/authValidation.utils.js";

test("User schema enforces fields, enums, defaults, indexes, and hides passwordHash on serialization", async () => {
    assert.equal(User.collection.collectionName, "users");
    assert.deepEqual(USER_ROLES, ["client", "admin"]);
    assert.deepEqual(USER_STATUSES, ["active", "suspended", "deleted"]);

    const passwordHashPath = User.schema.path("passwordHash");
    assert.equal(passwordHashPath.options.select, false);

    const indexes = User.schema.indexes();
    assert.ok(indexes.some(([spec, opts]) => spec.email === 1 && opts.unique === true));
    assert.ok(indexes.some(([spec]) => spec.role === 1 && spec.status === 1));

    const userDoc = new User({
        name: "  Rohith Kumar  ",
        email: "  ROHITH@Example.COM ",
        passwordHash: "$2b$12$hashedvalueplaceholder000000000000000000000000000000"
    });

    assert.equal(userDoc.name, "Rohith Kumar");
    assert.equal(userDoc.email, "rohith@example.com");
    assert.equal(userDoc.role, "client");
    assert.equal(userDoc.status, "active");
    assert.equal(userDoc.tokenVersion, 0);
    assert.equal(userDoc.lastLoginAt, null);
    assert.equal(userDoc.passwordChangedAt, null);

    await userDoc.validate();

    const serialized = userDoc.toJSON();
    assert.equal("passwordHash" in serialized, false);
    assert.equal("__v" in serialized, false);

    const invalidUser = new User({
        name: "A",
        email: "not-an-email",
        passwordHash: "hash",
        role: "superadmin",
        tokenVersion: -1
    });
    let invalidErr = null;
    try {
        await invalidUser.validate();
    } catch (err) {
        invalidErr = err;
    }
    assert.ok(invalidErr.errors.name);
    assert.ok(invalidErr.errors.email);
    assert.ok(invalidErr.errors.role);
    assert.ok(invalidErr.errors.tokenVersion);
});

test("RefreshToken schema enforces collection name, indexes (unique, TTL), and hides tokenHash on serialization", async () => {
    assert.equal(RefreshToken.collection.collectionName, "refresh_tokens");
    assert.equal(RefreshToken.schema.path("tokenHash").options.select, false);

    const indexes = RefreshToken.schema.indexes();
    assert.ok(indexes.some(([spec, opts]) => spec.tokenHash === 1 && opts.unique === true));
    assert.ok(indexes.some(([spec]) => spec.userId === 1 && spec.revokedAt === 1));
    assert.ok(indexes.some(([spec]) => spec.tokenFamilyId === 1));
    assert.ok(indexes.some(([spec, opts]) => spec.expiresAt === 1 && opts.expireAfterSeconds === 0));

    const tokenDoc = new RefreshToken({
        userId: new mongoose.Types.ObjectId(),
        tokenHash: "abc123sha256hash",
        sessionId: "sess-1",
        tokenFamilyId: "fam-1",
        expiresAt: new Date(Date.now() + 60000)
    });
    await tokenDoc.validate();
    assert.equal(tokenDoc.revokedAt, null);
    assert.equal(tokenDoc.replacedByTokenId, null);

    const serialized = tokenDoc.toJSON();
    assert.equal("tokenHash" in serialized, false);
});

test("authValidation.utils enforces strict input, password rules, 72-byte bcrypt limit, and mass assignment guards", () => {
    const valid = validateRegistrationInput({
        name: "  Rohith  ",
        email: "  Rohith@Example.COM ",
        password: "Example@12345",
        confirmPassword: "Example@12345"
    });
    assert.equal(valid.name, "Rohith");
    assert.equal(valid.email, "rohith@example.com");

    // Passphrases with spaces & special chars are supported
    assert.equal(
        validatePasswordStrength("correct horse battery staple!"),
        "correct horse battery staple!"
    );

    // Weak passwords rejected
    assert.throws(() => validatePasswordStrength("short"), (e) => e.code === "WEAK_PASSWORD");
    assert.throws(() => validatePasswordStrength("aaaaaaaaaaaa"), (e) => e.code === "WEAK_PASSWORD");
    assert.throws(() => validatePasswordStrength("password1234"), (e) => e.code === "WEAK_PASSWORD");

    // 72-byte UTF-8 bcrypt ceiling enforced without truncation
    assert.equal(BCRYPT_MAX_PASSWORD_BYTES, 72);
    assert.throws(
        () => validatePasswordStrength("A1!a".repeat(19)), // 76 bytes
        (e) => e.code === "PASSWORD_TOO_LONG"
    );
    assert.throws(
        () => validatePasswordStrength("A1!🚀".repeat(15)), // 75+ UTF-8 bytes
        (e) => e.code === "PASSWORD_TOO_LONG"
    );

    // Mass assignment & NoSQL injection rejected
    assert.throws(
        () =>
            validateRegistrationInput({
                name: "Rohith",
                email: "rohith@example.com",
                password: "Example@12345",
                confirmPassword: "Example@12345",
                role: "admin"
            }),
        (e) => e.status === 403 && e.code === "RESTRICTED_FIELD_NOT_ALLOWED"
    );

    assert.throws(
        () => validateLoginInput({ email: { $gt: "" }, password: "Example@12345" }),
        (e) => e.status === 400 && e.code === "UNSAFE_INPUT_KEYS"
    );

    assert.throws(
        () => validateProfileUpdateInput({ name: "Rohith", role: "admin" }),
        (e) => e.status === 403 && e.code === "RESTRICTED_FIELD_NOT_ALLOWED"
    );

    assert.throws(
        () =>
            validateChangePasswordInput({
                currentPassword: "Example@12345",
                newPassword: "NewExample@12345",
                confirmPassword: "Mismatch@12345"
            }),
        (e) => e.code === "PASSWORD_MISMATCH"
    );
});

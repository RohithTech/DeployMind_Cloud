import { ValidationError } from "./fileValidator.js";

export const MIN_NAME_LENGTH = 2;
export const MAX_NAME_LENGTH = 80;
export const MAX_EMAIL_LENGTH = 254;
export const MIN_PASSWORD_LENGTH = 12;
export const BCRYPT_MAX_PASSWORD_BYTES = 72;

const EMAIL_FORMAT_REGEX = /^[^\s@<>()[\]\\,;:\"]+@[^\s@<>()[\]\\,;:\"]+\.[^\s@<>()[\]\\,;:\"]{2,}$/;

const RESTRICTED_SENSITIVE_FIELDS = new Set([
    "role",
    "status",
    "tokenVersion",
    "passwordHash",
    "passwordChangedAt",
    "lastLoginAt",
    "isAdmin",
    "_id",
    "id"
]);

const WEAK_PASSWORD_BLOCKLIST = new Set([
    "password1234",
    "password12345",
    "password@123",
    "password@1234",
    "123456789012",
    "qwertyuiop12",
    "admin@123456",
    "letmein12345",
    "welcome12345"
]);

const hasUnsafeMongoKeys = (value) => {
    if (Array.isArray(value)) {
        return value.some((item) => hasUnsafeMongoKeys(item));
    }
    if (value && typeof value === "object") {
        for (const key of Object.keys(value)) {
            if (key.startsWith("$") || key.includes(".")) {
                return true;
            }
            if (hasUnsafeMongoKeys(value[key])) {
                return true;
            }
        }
    }
    return false;
};

export const ensurePlainObjectBody = (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ValidationError(
            "Request body must be a valid JSON object.",
            400,
            "INVALID_REQUEST_BODY"
        );
    }

    if (hasUnsafeMongoKeys(body)) {
        throw new ValidationError(
            "Request payload contains prohibited operator or dotted keys.",
            400,
            "UNSAFE_INPUT_KEYS"
        );
    }

    return body;
};

export const assertAllowedFields = (body, allowedFields) => {
    const allowedSet = new Set(allowedFields);
    const keys = Object.keys(body);

    const restrictedFound = keys.filter((k) => RESTRICTED_SENSITIVE_FIELDS.has(k));
    if (restrictedFound.length > 0) {
        throw new ValidationError(
            `Restricted field(s) cannot be supplied: ${restrictedFound.join(", ")}.`,
            403,
            "RESTRICTED_FIELD_NOT_ALLOWED",
            { restrictedFields: restrictedFound }
        );
    }

    const unexpectedFound = keys.filter((k) => !allowedSet.has(k));
    if (unexpectedFound.length > 0) {
        throw new ValidationError(
            `Unexpected field(s) in request body: ${unexpectedFound.join(", ")}.`,
            400,
            "UNEXPECTED_FIELDS",
            { unexpectedFields: unexpectedFound }
        );
    }
};

export const validateName = (rawName) => {
    if (typeof rawName !== "string") {
        throw new ValidationError("Name must be a string.", 400, "INVALID_NAME");
    }

    if (/[\0\r\n]/.test(rawName)) {
        throw new ValidationError("Name contains invalid control characters.", 400, "INVALID_NAME");
    }

    const trimmed = rawName.trim();
    if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
        throw new ValidationError(
            `Name must be between ${MIN_NAME_LENGTH} and ${MAX_NAME_LENGTH} characters.`,
            400,
            "INVALID_NAME"
        );
    }

    return trimmed;
};

export const validateAndNormalizeEmail = (rawEmail) => {
    if (typeof rawEmail !== "string") {
        throw new ValidationError("Email must be a string.", 400, "INVALID_EMAIL");
    }

    const normalized = rawEmail.trim().toLowerCase();
    if (!normalized || normalized.length > MAX_EMAIL_LENGTH) {
        throw new ValidationError(
            `Email is required and must not exceed ${MAX_EMAIL_LENGTH} characters.`,
            400,
            "INVALID_EMAIL"
        );
    }

    if (!EMAIL_FORMAT_REGEX.test(normalized) || normalized.includes("..")) {
        throw new ValidationError("Please provide a valid email address.", 400, "INVALID_EMAIL");
    }

    const [localPart] = normalized.split("@");
    if (!localPart || localPart.length > 64) {
        throw new ValidationError("Please provide a valid email address.", 400, "INVALID_EMAIL");
    }

    return normalized;
};

export const validatePasswordStrength = (password, { fieldName = "password" } = {}) => {
    if (typeof password !== "string" || password.length === 0) {
        throw new ValidationError(`${fieldName} is required.`, 400, "MISSING_PASSWORD");
    }

    if (/[\0]/.test(password) || !password.trim()) {
        throw new ValidationError(
            `${fieldName} cannot be blank or contain null bytes.`,
            400,
            "WEAK_PASSWORD"
        );
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new ValidationError(
            `${fieldName} must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
            400,
            "WEAK_PASSWORD"
        );
    }

    const byteLength = Buffer.byteLength(password, "utf8");
    if (byteLength > BCRYPT_MAX_PASSWORD_BYTES) {
        throw new ValidationError(
            `${fieldName} must not exceed ${BCRYPT_MAX_PASSWORD_BYTES} UTF-8 bytes.`,
            400,
            "PASSWORD_TOO_LONG"
        );
    }

    const lowerTrimmed = password.trim().toLowerCase();
    if (WEAK_PASSWORD_BLOCKLIST.has(lowerTrimmed)) {
        throw new ValidationError(
            `${fieldName} is too common. Choose a stronger password or passphrase.`,
            400,
            "WEAK_PASSWORD"
        );
    }

    // Reject single-character repetition like "aaaaaaaaaaaa"
    if (new Set(password).size < 4) {
        throw new ValidationError(
            `${fieldName} is too repetitive. Include more varied characters.`,
            400,
            "WEAK_PASSWORD"
        );
    }

    const hasLower = /[a-z]/.test(password);
    const hasUpper = /[A-Z]/.test(password);
    const hasDigit = /\d/.test(password);
    const hasSpecial = /[^A-Za-z0-9]/.test(password);
    const classesCount = [hasLower, hasUpper, hasDigit, hasSpecial].filter(Boolean).length;

    const words = password.trim().split(/\s+/).filter(Boolean);
    const isStrongPassphrase = password.length >= 16 && words.length >= 3 && new Set(password).size >= 8;

    if (classesCount < 3 && !isStrongPassphrase) {
        throw new ValidationError(
            `${fieldName} must include at least 3 of: uppercase, lowercase, number, and special character (or be a 16+ character multi-word passphrase).`,
            400,
            "WEAK_PASSWORD"
        );
    }

    return password;
};

export const validateRegistrationInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["name", "email", "password", "confirmPassword"]);

    if (
        body.name === undefined ||
        body.email === undefined ||
        body.password === undefined ||
        body.confirmPassword === undefined
    ) {
        throw new ValidationError(
            "name, email, password, and confirmPassword are all required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    const name = validateName(body.name);
    const email = validateAndNormalizeEmail(body.email);
    const password = validatePasswordStrength(body.password, { fieldName: "password" });

    if (typeof body.confirmPassword !== "string") {
        throw new ValidationError("confirmPassword must be a string.", 400, "PASSWORD_MISMATCH");
    }

    if (password !== body.confirmPassword) {
        throw new ValidationError(
            "Password and confirmPassword do not match.",
            400,
            "PASSWORD_MISMATCH"
        );
    }

    return { name, email, password };
};

export const validateLoginInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["email", "password"]);

    if (body.email === undefined || body.password === undefined) {
        throw new ValidationError(
            "Email and password are required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    const email = validateAndNormalizeEmail(body.email);
    if (typeof body.password !== "string" || body.password.length === 0) {
        throw new ValidationError("Email and password are required.", 400, "MISSING_REQUIRED_FIELDS");
    }

    return { email, password: body.password };
};

export const validateProfileUpdateInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["name"]);

    if (body.name === undefined) {
        throw new ValidationError("name is required.", 400, "MISSING_REQUIRED_FIELDS");
    }

    return { name: validateName(body.name) };
};

export const validateChangePasswordInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["currentPassword", "newPassword", "confirmPassword"]);

    if (
        body.currentPassword === undefined ||
        body.newPassword === undefined ||
        body.confirmPassword === undefined
    ) {
        throw new ValidationError(
            "currentPassword, newPassword, and confirmPassword are all required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    if (typeof body.currentPassword !== "string" || body.currentPassword.length === 0) {
        throw new ValidationError("Current password is required.", 400, "MISSING_REQUIRED_FIELDS");
    }

    const newPassword = validatePasswordStrength(body.newPassword, { fieldName: "newPassword" });

    if (typeof body.confirmPassword !== "string" || newPassword !== body.confirmPassword) {
        throw new ValidationError(
            "newPassword and confirmPassword do not match.",
            400,
            "PASSWORD_MISMATCH"
        );
    }

    return {
        currentPassword: body.currentPassword,
        newPassword
    };
};

const OTP_FORMAT_REGEX = /^\d{6}$/;
const RESET_TOKEN_HEX_REGEX = /^[a-f0-9]{64}$/i;

export const validateForgotPasswordInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["email"]);

    if (body.email === undefined) {
        throw new ValidationError("Email is required.", 400, "MISSING_REQUIRED_FIELDS");
    }

    return { email: validateAndNormalizeEmail(body.email) };
};

export const validateResendOtpInput = (rawBody) => validateForgotPasswordInput(rawBody);

export const validateVerifyOtpInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["email", "otp"]);

    if (body.email === undefined || body.otp === undefined) {
        throw new ValidationError(
            "Email and otp are required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    const email = validateAndNormalizeEmail(body.email);

    if (typeof body.otp !== "string" || !OTP_FORMAT_REGEX.test(body.otp.trim())) {
        throw new ValidationError(
            "OTP must be a 6-digit numerical code.",
            400,
            "INVALID_OTP_FORMAT"
        );
    }

    return { email, otp: body.otp.trim() };
};

export const validateResetPasswordInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["resetToken", "newPassword", "confirmPassword"]);

    if (
        body.resetToken === undefined ||
        body.newPassword === undefined ||
        body.confirmPassword === undefined
    ) {
        throw new ValidationError(
            "resetToken, newPassword, and confirmPassword are all required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    if (
        typeof body.resetToken !== "string" ||
        !RESET_TOKEN_HEX_REGEX.test(body.resetToken.trim())
    ) {
        throw new ValidationError(
            "Invalid or expired password reset token.",
            400,
            "INVALID_RESET_TOKEN"
        );
    }

    const newPassword = validatePasswordStrength(body.newPassword, { fieldName: "newPassword" });

    if (typeof body.confirmPassword !== "string" || newPassword !== body.confirmPassword) {
        throw new ValidationError(
            "newPassword and confirmPassword do not match.",
            400,
            "PASSWORD_MISMATCH"
        );
    }

    return {
        resetToken: body.resetToken.trim(),
        newPassword
    };
};

export const validateCreatePasswordInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["newPassword", "confirmPassword"]);

    if (body.newPassword === undefined || body.confirmPassword === undefined) {
        throw new ValidationError(
            "newPassword and confirmPassword are required.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    const newPassword = validatePasswordStrength(body.newPassword, { fieldName: "newPassword" });

    if (typeof body.confirmPassword !== "string" || newPassword !== body.confirmPassword) {
        throw new ValidationError(
            "newPassword and confirmPassword do not match.",
            400,
            "PASSWORD_MISMATCH"
        );
    }

    return { newPassword };
};

export const validateGooglePasswordConfirmInput = (rawBody) => {
    const body = ensurePlainObjectBody(rawBody);
    assertAllowedFields(body, ["currentPassword"]);

    if (typeof body.currentPassword !== "string" || body.currentPassword.length === 0) {
        throw new ValidationError(
            "Current password is required to continue.",
            400,
            "MISSING_REQUIRED_FIELDS"
        );
    }

    return { currentPassword: body.currentPassword };
};

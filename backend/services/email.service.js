import nodemailer from "nodemailer";

import { ValidationError } from "../utils/fileValidator.js";

const DEFAULT_SMTP_HOST = "smtp.gmail.com";
const DEFAULT_SMTP_PORT = 465;
const DEFAULT_SMTP_FROM_NAME = "DeployMind";

const parsePort = (raw, fallback) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
        return fallback;
    }
    return parsed;
};

const parseBoolean = (raw, fallback) => {
    if (typeof raw !== "string" || !raw.trim()) {
        return fallback;
    }
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
    return fallback;
};

export const escapeHtml = (value) => {
    if (value === null || value === undefined) {
        return "";
    }
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
};

export const getSmtpConfig = () => {
    const host = process.env.SMTP_HOST ? process.env.SMTP_HOST.trim() : DEFAULT_SMTP_HOST;
    const port = parsePort(process.env.SMTP_PORT, DEFAULT_SMTP_PORT);
    const secure = parseBoolean(process.env.SMTP_SECURE, port === 465);
    const user = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : "";
    const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.trim() : "";
    const fromName = process.env.SMTP_FROM_NAME
        ? process.env.SMTP_FROM_NAME.trim()
        : DEFAULT_SMTP_FROM_NAME;
    const fromEmail = process.env.SMTP_FROM_EMAIL
        ? process.env.SMTP_FROM_EMAIL.trim()
        : user;

    const isConfigured = Boolean(host && port && user && pass && fromEmail);

    return {
        host,
        port,
        secure,
        user,
        pass,
        fromName,
        fromEmail,
        isConfigured
    };
};

export const buildPasswordResetOtpEmail = ({
    otp,
    recipientName = "",
    expirySeconds = 60,
    fromName = DEFAULT_SMTP_FROM_NAME
}) => {
    const safeOtp = escapeHtml(otp);
    const safeBrand = escapeHtml(fromName);
    const safeName = recipientName ? escapeHtml(recipientName.trim()) : "";
    const safeExpiry = Number.isFinite(Number(expirySeconds)) ? Number(expirySeconds) : 60;
    const greeting = safeName ? `Hello ${safeName},` : "Hello,";
    const plainGreeting = recipientName && recipientName.trim()
        ? `Hello ${recipientName.trim()},`
        : "Hello,";

    const subject = "DeployMind — Password Reset Verification Code";

    const text = [
        plainGreeting,
        "",
        "We received a request to reset your DeployMind password.",
        "",
        "Your verification code is:",
        "",
        String(otp),
        "",
        `This code is valid for ${safeExpiry} seconds.`,
        "",
        "Do not share this code with anyone.",
        "",
        "If you did not request a password reset, you can",
        "safely ignore this email.",
        "",
        "Regards,",
        "DeployMind Security Team"
    ].join("\n");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeBrand} — Password Reset Verification Code</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f3f6fb;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 12px rgba(15,23,42,0.05);">
          <tr>
            <td style="background:linear-gradient(135deg,#0f172a 0%,#1d4ed8 100%);padding:24px 32px;text-align:left;">
              <h1 style="margin:0;font-size:22px;font-weight:700;letter-spacing:0.3px;color:#ffffff;">${safeBrand}</h1>
              <p style="margin:4px 0 0 0;font-size:13px;color:#cbd5e1;">Password Reset Verification</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#1e293b;">${greeting}</p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#334155;">
                We received a request to reset your ${safeBrand} account password. Use the six-digit verification code below to continue:
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
                <tr>
                  <td align="center" style="background-color:#eff6ff;border:1px dashed #2563eb;border-radius:10px;padding:18px 16px;">
                    <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:#1e3a8a;display:inline-block;padding-left:10px;">${safeOtp}</span>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#b91c1c;font-weight:600;">
                This code is valid for ${safeExpiry} seconds.
              </p>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
                For your security, <strong>do not share this code with anyone</strong>. ${safeBrand} will never ask you for your verification code or password.
              </p>
              <p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:#64748b;">
                If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
              </p>
              <hr style="border:none;border-top:1px solid #e2e8f0;margin:0 0 20px 0;" />
              <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">
                Regards,<br />
                <strong style="color:#0f172a;">${safeBrand} Security Team</strong>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return { subject, text, html };
};

export const createEmailService = (deps = {}) => {
    const mailLib = deps.nodemailer || nodemailer;
    const getConfig = deps.getSmtpConfig || getSmtpConfig;
    let cachedTransporter = deps.transporter || null;
    let cachedConfigKey = null;

    const getTransporter = (config) => {
        if (deps.transporter) {
            return deps.transporter;
        }

        const key = `${config.host}:${config.port}:${config.secure}:${config.user}`;
        if (!cachedTransporter || cachedConfigKey !== key) {
            cachedTransporter = mailLib.createTransport({
                host: config.host,
                port: config.port,
                secure: config.secure,
                auth: {
                    user: config.user,
                    pass: config.pass
                },
                connectionTimeout: 10000,
                greetingTimeout: 10000,
                socketTimeout: 15000
            });
            cachedConfigKey = key;
        }

        return cachedTransporter;
    };

    const sendPasswordResetOtpEmail = async ({
        to,
        otp,
        recipientName = "",
        expirySeconds = 60
    }) => {
        const config = getConfig();

        if (!deps.transporter && !config.isConfigured) {
            throw new ValidationError(
                "Email delivery service is not configured.",
                503,
                "EMAIL_CONFIG_MISSING"
            );
        }

        const fromName = config.fromName || DEFAULT_SMTP_FROM_NAME;
        const fromEmail = config.fromEmail || "no-reply@deploymind.local";
        const sanitizedFromName = fromName.replace(/[\r\n"]/g, "").trim() || DEFAULT_SMTP_FROM_NAME;

        const { subject, text, html } = buildPasswordResetOtpEmail({
            otp,
            recipientName,
            expirySeconds,
            fromName: sanitizedFromName
        });

        try {
            const transporter = getTransporter(config);
            const info = await transporter.sendMail({
                from: `"${sanitizedFromName}" <${fromEmail}>`,
                to,
                subject,
                text,
                html
            });

            return {
                sent: true,
                messageId: info && info.messageId ? info.messageId : null
            };
        } catch (error) {
            const safeErrorCode =
                error && typeof error.code === "string" ? error.code : "SMTP_SEND_ERROR";
            throw new ValidationError(
                "Unable to send verification email at this time.",
                503,
                "EMAIL_DELIVERY_FAILED",
                { reasonCode: safeErrorCode }
            );
        }
    };

    return {
        sendPasswordResetOtpEmail
    };
};

const defaultEmailService = createEmailService();

export const sendPasswordResetOtpEmail = (payload) =>
    defaultEmailService.sendPasswordResetOtpEmail(payload);

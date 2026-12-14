const nodemailer = require("nodemailer");

function getTransport() {
    const required = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"];
    if (required.some(name => !String(process.env[name] || "").trim())) return null;
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
}

async function sendPasswordResetEmail({ to, name, resetUrl }) {
    if (
        process.env.COOPERATIVE_ENV === "development" ||
        process.env.EMAIL_DISABLED === "true"
    ) {
        const error = new Error(
            "Email delivery is disabled in this environment."
        );
        error.code = "EMAIL_DISABLED";
        throw error;
    }
    const brevoApiKey = String(process.env.BREVO_API_KEY || "").trim();
    if (brevoApiKey) {
        const senderEmail = String(process.env.BREVO_FROM_EMAIL || process.env.SMTP_USER || "").trim();
        const senderName = String(process.env.BREVO_FROM_NAME || "NIS Al-Ameen Cooperative").trim();
        if (!senderEmail) {
            const error = new Error("Brevo sender email is not configured.");
            error.code = "EMAIL_NOT_CONFIGURED";
            throw error;
        }
        const response = await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            headers: {
                accept: "application/json",
                "api-key": brevoApiKey,
                "content-type": "application/json",
            },
            body: JSON.stringify({
                sender: { name: senderName, email: senderEmail },
                to: [{ email: to, name: name || undefined }],
                subject: "Reset your NIS Al-Ameen Cooperative password",
                textContent: `Hello ${name || "member"},\n\nUse this secure link to reset your password within 30 minutes:\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
            }),
        });
        if (!response.ok) {
            const detail = await response.text();
            throw new Error(`Brevo email request failed (${response.status}): ${detail.slice(0, 300)}`);
        }
        return;
    }
    const transport = getTransport();
    if (!transport) {
        const error = new Error("Password recovery email is not configured yet. Contact the cooperative administrator.");
        error.code = "EMAIL_NOT_CONFIGURED";
        throw error;
    }
    await transport.sendMail({
        from: process.env.SMTP_FROM,
        to,
        subject: "Reset your NIS Al-Ameen Cooperative password",
        text: `Hello ${name || "member"},\n\nUse this secure link to reset your password within 30 minutes:\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
    });
}

module.exports = { sendPasswordResetEmail };

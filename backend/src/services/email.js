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

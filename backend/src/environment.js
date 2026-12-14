
const path = require("path");
const dotenv = require("dotenv");

const isDevelopment =
    process.env.COOPERATIVE_ENV === "development";

const envFile = path.resolve(
    __dirname,
    isDevelopment ? "../.env.development" : "../.env"
);

const result = dotenv.config({
    path: envFile,
    override: isDevelopment,
    quiet: true
});

if (isDevelopment) {
    if (result.error) {
        throw new Error(
            "Development environment file could not be loaded."
        );
    }

    const required = {
        DB_HOST: "localhost",
        DB_PORT: "3306",
        DB_NAME: "cooperative_dev",
        DB_USER: "cooperative_dev_user",
        DB_SSL: "false"
    };

    for (const [key, expected] of Object.entries(required)) {
        if (process.env[key] !== expected) {
            throw new Error(
                `Development safety check failed: ${key}`
            );
        }
    }

    if (!result.parsed.DB_PASSWORD ||
        !result.parsed.JWT_SECRET ||
        result.parsed.JWT_SECRET.length < 32) {
        throw new Error(
            "Development credentials are missing or invalid."
        );
    }

    // Prevent inherited production email configuration.
    const emailVariables = [
        "BREVO_API_KEY",
        "BREVO_FROM_EMAIL",
        "BREVO_FROM_NAME",
        "SMTP_HOST",
        "SMTP_PORT",
        "SMTP_USER",
        "SMTP_PASSWORD",
        "SMTP_SECURE",
        "SMTP_FROM"
    ];

    for (const key of emailVariables) {
        delete process.env[key];
    }

    process.env.EMAIL_DISABLED = "true";

    process.env.PORT = "5000";
    process.env.FRONTEND_URL = "http://localhost:5173";
    process.env.FRONTEND_ORIGINS =
        "http://localhost:5173,http://localhost:5000";

    process.env.PUBLIC_BASE_URL =
        "http://localhost:5000";

    process.env.INTERNAL_API_BASE_URL =
        "http://localhost:5000";

    console.log(
        "[DEVELOPMENT] Local database configuration verified."
    );
}

module.exports = { isDevelopment };

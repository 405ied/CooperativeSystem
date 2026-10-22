const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
require("dotenv").config({ path: path.join(__dirname, ".env") });

(async () => {
    const sslEnabled = ["true", "1", "required"].includes(String(process.env.DB_SSL || "").toLowerCase());
    const caPath = path.join(__dirname, "certs", "ca.pem");
    const ca = process.env.DB_SSL_CA
        ? process.env.DB_SSL_CA.replace(/\\n/g, "\n")
        : fs.existsSync(caPath) ? fs.readFileSync(caPath, "utf8") : undefined;
    const db = await mysql.createConnection({
        host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER,
        password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
        ssl: sslEnabled ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : undefined,
        multipleStatements: true
    });
    try {
        const migration = fs.readFileSync(path.join(__dirname, "sql", "024_administrator_activity.sql"), "utf8");
        const createTable = migration.split(/\r?\n(?=ALTER TABLE)/i)[0];
        await db.query(createTable);
        for (const table of ["users", "member_portal_accounts"]) {
            const [[column]] = await db.query(
                "SELECT COUNT(*) AS found FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name='session_version'",
                [table]
            );
            if (!Number(column.found)) await db.query(`ALTER TABLE \`${table}\` ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0`);
        }
        const [[result]] = await db.query(`SELECT
            (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='administrator_activity') AS activity_table,
            (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='users' AND column_name='session_version') AS staff_session_version,
            (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member_portal_accounts' AND column_name='session_version') AS member_session_version`);
        console.table([result]);
    } finally { await db.end(); }
})().catch(error => { console.error("Migration 024 failed:", error.message); process.exitCode = 1; });

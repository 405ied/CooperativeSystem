const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
require("dotenv").config();

const sslEnabled = ["true", "1", "required"].includes(String(process.env.DB_SSL || "").trim().toLowerCase());

async function main() {
    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: process.env.DB_PORT,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        ssl: sslEnabled ? { rejectUnauthorized: true, ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, "\n") } : {}) } : undefined,
        multipleStatements: true,
    });
    try {
        const sql = fs.readFileSync(path.join(__dirname, "sql", "022_member_pin_and_loan_guarantors.sql"), "utf8");
        await connection.query(sql);
        const [[result]] = await connection.query(`SELECT
            EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'loan_application_guarantors') AS guarantor_table,
            EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'member_portal_accounts' AND column_name = 'transaction_pin_hash') AS pin_column`);
        console.table([result]);
    } finally { await connection.end(); }
}

main().catch(error => { console.error("Migration 022 failed:", error.message); process.exitCode = 1; });

const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const pool = require("./src/db");

(async () => {
    try {
        const [[arrearsColumn]] = await pool.query(
            `SELECT COUNT(*) AS found FROM information_schema.columns
             WHERE table_schema = DATABASE() AND table_name = 'member_opening_balances'
               AND column_name = 'development_levy_arrears'`
        );
        if (Number(arrearsColumn.found) !== 1) {
            throw new Error("Apply migration 032 first; member_opening_balances.development_levy_arrears is missing.");
        }

        const migration = fs.readFileSync(path.join(__dirname, "sql", "033_member_requests_and_retirement.sql"), "utf8");
        const statements = migration.split(/;\s*(?:\r?\n|$)/).map(statement => statement.trim()).filter(Boolean);
        for (const statement of statements) await pool.query(statement);

        const [[verification]] = await pool.query(`
            SELECT COUNT(*) AS found FROM information_schema.tables
            WHERE table_schema = DATABASE() AND table_name IN (
                'member_seasonal_events', 'member_savings_withdrawal_requests',
                'member_exit_requests', 'member_profile_transfers'
            )
        `);
        if (Number(verification.found) !== 4) throw new Error("Migration verification did not find all four member-request tables.");
        console.log("Migration 033 applied or already current: all four member-request tables are present.");
    } finally {
        await pool.end();
    }
})().catch(error => {
    console.error("Migration 033 failed:", error.message);
    process.exitCode = 1;
});

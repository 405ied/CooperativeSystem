const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const pool = require("./src/db");

(async () => {
    try {
        const migration = fs.readFileSync(path.join(__dirname, "sql", "034_opening_balance_adjustments.sql"), "utf8");
        await pool.query(migration);
        const [[verification]] = await pool.query(`
            SELECT COUNT(*) AS found FROM information_schema.tables
            WHERE table_schema = DATABASE() AND table_name = 'member_opening_balance_adjustments'
        `);
        if (Number(verification.found) !== 1) throw new Error("Migration verification did not find the adjustment-history table.");
        console.log("Migration 034 applied or already current: posted opening-balance adjustment history is ready.");
    } finally {
        await pool.end();
    }
})().catch(error => {
    console.error("Migration 034 failed:", error.message);
    process.exitCode = 1;
});

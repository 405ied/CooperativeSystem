const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const pool = require("./src/db");

(async () => {
    try {
        const [[existing]] = await pool.query(
            `SELECT COUNT(*) AS found
             FROM information_schema.columns
             WHERE table_schema = DATABASE()
               AND table_name = 'member_opening_balances'
               AND column_name = 'development_levy_arrears'`
        );

        if (Number(existing.found) === 0) {
            await pool.query(`
                ALTER TABLE member_opening_balances
                ADD COLUMN development_levy_arrears DECIMAL(18,2) NOT NULL DEFAULT 0
                AFTER other_member_asset
            `);
            console.log("Migration 032 applied: opening development-levy arrears column added.");
        } else {
            console.log("Migration 032 already applied: opening development-levy arrears column exists.");
        }

        const [[verified]] = await pool.query(
            `SELECT COUNT(*) AS found
             FROM information_schema.columns
             WHERE table_schema = DATABASE()
               AND table_name = 'member_opening_balances'
               AND column_name = 'development_levy_arrears'
               AND column_type LIKE 'decimal%'`
        );
        if (Number(verified.found) !== 1) throw new Error("Migration verification did not find the expected decimal column.");
    } finally {
        await pool.end();
    }
})().catch(error => {
    console.error("Migration 032 failed:", error.message);
    process.exitCode = 1;
});

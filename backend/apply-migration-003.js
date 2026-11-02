const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const pool = require("./src/db");

(async () => {
    try {
        const columns = [
            ["contact_person_name", "VARCHAR(150) NULL AFTER identification_no"],
            ["contact_person_phone", "VARCHAR(25) NULL AFTER contact_person_name"],
            ["contact_person_email", "VARCHAR(120) NULL AFTER contact_person_phone"],
            ["referee_member_id", "BIGINT NULL AFTER contact_person_email"]
        ];
        for (const [columnName, definition] of columns) {
            const [[column]] = await pool.query(`
                SELECT COUNT(*) AS found FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = 'external_customers' AND column_name = ?
            `, [columnName]);
            if (Number(column.found) === 0) {
                await pool.query(`ALTER TABLE external_customers ADD COLUMN ${columnName} ${definition}`);
            }
        }

        const [[index]] = await pool.query(`
            SELECT COUNT(*) AS found FROM information_schema.statistics
            WHERE table_schema = DATABASE() AND table_name = 'external_customers'
              AND index_name = 'idx_external_customer_referee'
        `);
        if (Number(index.found) === 0) {
            await pool.query("ALTER TABLE external_customers ADD KEY idx_external_customer_referee (referee_member_id)");
        }

        const [[constraint]] = await pool.query(`
            SELECT COUNT(*) AS found FROM information_schema.table_constraints
            WHERE constraint_schema = DATABASE() AND table_name = 'external_customers'
              AND constraint_name = 'fk_external_customer_referee' AND constraint_type = 'FOREIGN KEY'
        `);
        if (Number(constraint.found) === 0) {
            await pool.query(`ALTER TABLE external_customers
                ADD CONSTRAINT fk_external_customer_referee
                FOREIGN KEY (referee_member_id) REFERENCES members(member_id)`);
        }

        const [[verification]] = await pool.query(`
            SELECT
                (SELECT COUNT(*) FROM information_schema.columns
                 WHERE table_schema = DATABASE() AND table_name = 'external_customers'
                   AND column_name IN ('contact_person_name','contact_person_phone','contact_person_email','referee_member_id')) AS columns_found,
                (SELECT COUNT(*) FROM information_schema.table_constraints
                 WHERE constraint_schema = DATABASE() AND table_name = 'external_customers'
                   AND constraint_name = 'fk_external_customer_referee' AND constraint_type = 'FOREIGN KEY') AS referee_fk_found
        `);
        if (Number(verification.columns_found) !== 4 || Number(verification.referee_fk_found) !== 1) {
            throw new Error("Migration verification did not find all contact/referee fields and the member reference.");
        }
        console.log("Migration 003 applied or already current: external-customer contact and referee fields are ready.");
    } finally {
        await pool.end();
    }
})().catch(error => {
    console.error("Migration 003 failed:", error.message);
    process.exitCode = 1;
});

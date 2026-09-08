require("dotenv").config();
const pool = require("./src/db");

async function verifyOfficials() {
    try {
        const [rows] = await pool.query(`
            SELECT office_title, full_name, username, email,
                   must_change_password, status
            FROM users
            WHERE office_title IS NOT NULL
            ORDER BY user_id
        `);
        console.table(rows);
        console.log(`TOTAL OFFICIALS: ${rows.length}`);
    } catch (error) {
        console.error(`Unable to verify officials: ${error.message}`);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

verifyOfficials();

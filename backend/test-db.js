require("dotenv").config();
const pool = require("./src/db");

async function testDatabase() {
    try {
        const [rows] = await pool.query(`
            SELECT
                DATABASE() AS database_name,
                VERSION() AS mysql_version,
                NOW() AS server_time
        `);

        console.log("Database connection successful!");
        console.table(rows);
    } catch (error) {
        console.error("Database connection failed:");
        console.error(error.message);
    } finally {
        await pool.end();
    }
}

testDatabase();
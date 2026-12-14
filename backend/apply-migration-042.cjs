
/**
 * Migration 042: Treasury Management
 * NIS Al-Ameen Cooperative Management System
 *
 * Read-only preflight.
 * Database modifications are intentionally disabled.
 */

const fs = require("node:fs");
const path = require("node:path");

require("dotenv").config({
    path: path.join(__dirname, ".env"),
    quiet: true
});

const pool = require("./src/db");

const migrationPath = path.join(
    __dirname,
    "sql",
    "042_treasury_management.sql"
);

const expectedTables = [
    "cash_custody_accounts",
    "treasury_expense_categories",
    "treasury_transactions",
    "treasury_transaction_reviews",
    "cash_reconciliations"
];

const requiredColumns = [
    ["users", "user_id", "bigint"],
    ["chart_of_accounts", "account_id", "int"],
    ["cooperative_periods", "period_id", "int"],
    ["bank_accounts", "bank_account_id", "int"],
    ["journal_entries", "journal_id", "bigint"]
];

async function main() {
    let connection;

    try {
        console.log("\n=== MIGRATION 042 PREFLIGHT ===\n");

        if (process.argv.includes("--apply")) {
            throw new Error(
                "Migration application is disabled pending isolated database testing."
            );
        }

        if (!fs.existsSync(migrationPath)) {
            throw new Error("Migration SQL file not found.");
        }

        const sql = fs.readFileSync(migrationPath, "utf8");

        const declarations = [
            ...sql.matchAll(
                /^\s*CREATE TABLE IF NOT EXISTS\s+(\w+)/gim
            )
        ].map(match => match[1]);

        console.log("Migration file:", migrationPath);
        console.log("Declared tables:", declarations.length);

        const validDeclarations =
            declarations.length === expectedTables.length &&
            expectedTables.every(
                table => declarations.includes(table)
            );

        if (!validDeclarations) {
            throw new Error(
                "Migration table declarations do not match expectations."
            );
        }

        connection = await pool.getConnection();

        const [[database]] = await connection.query(`
            SELECT DATABASE() AS database_name,
                   VERSION() AS mysql_version
        `);

        console.log("\n=== CONNECTED DATABASE ===");
        console.table([database]);

        const [columns] = await connection.query(`
            SELECT TABLE_NAME,
                   COLUMN_NAME,
                   COLUMN_TYPE,
                   COLUMN_KEY
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN (
                  'users',
                  'chart_of_accounts',
                  'cooperative_periods',
                  'bank_accounts',
                  'journal_entries'
              )
        `);

        const compatibility = requiredColumns.map(
            ([table, column, expected]) => {
                const actual = columns.find(
                    item =>
                        item.TABLE_NAME === table &&
                        item.COLUMN_NAME === column
                );

                return {
                    table,
                    column,
                    expected,
                    actual: actual?.COLUMN_TYPE || "MISSING",
                    compatible:
                        actual?.COLUMN_TYPE === expected &&
                        actual?.COLUMN_KEY === "PRI"
                };
            }
        );

        console.log("\n=== FOREIGN KEY COMPATIBILITY ===");
        console.table(compatibility);

        const [existing] = await connection.query(`
            SELECT TABLE_NAME
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN (?)
        `, [expectedTables]);

        console.log("\n=== MIGRATION TABLE STATUS ===");

        console.table(
            expectedTables.map(table => ({
                table,
                status: existing.some(
                    item => item.TABLE_NAME === table
                ) ? "EXISTS" : "NOT CREATED"
            }))
        );

        const [accounts] = await connection.query(`
            SELECT account_code,
                   account_name,
                   account_type,
                   normal_balance,
                   allow_posting,
                   is_active
            FROM chart_of_accounts
            WHERE account_code IN (
                '1010','1011','1012','1013',
                '1140','2030','4030',
                '5010','5020','5030','5040','5050'
            )
            ORDER BY account_code
        `);

        console.log("\n=== ACCOUNT CONFIGURATION ===");
        console.table(accounts);

        const [periods] = await connection.query(`
            SELECT period_id,
                   period_name,
                   status
            FROM cooperative_periods
            ORDER BY start_date DESC
        `);

        console.log("\n=== COOPERATIVE PERIODS ===");
        console.table(periods);

        if (compatibility.some(item => !item.compatible)) {
            throw new Error(
                "Foreign key compatibility check failed."
            );
        }

        if (existing.length > 0) {
            throw new Error(
                "Existing migration tables detected. Inspect before proceeding."
            );
        }

        console.log("\nPREFLIGHT CHECKS PASSED.");
        console.log("No database changes were made.");
        console.log("Migration execution remains disabled.");

    } catch (error) {
        console.error("\nPREFLIGHT FAILED:");
        console.error(error.message);
        process.exitCode = 1;

    } finally {
        if (connection) {
            connection.release();
        }

        await pool.end();
    }
}

main();

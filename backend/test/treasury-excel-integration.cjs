const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

if (process.env.COOPERATIVE_ENV !== "development") {
    throw new Error(
        "This integration test requires development mode."
    );
}

const pool = require("../src/db");

const {
    getTreasuryCashBook
} = require("../src/services/treasuryReporting");

const {
    analyseTreasuryCashBook
} = require("../src/services/treasuryAnalysis");

const {
    generateTreasuryExcel
} = require("../src/services/treasuryExcel");

async function main() {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: "2026-11-21",
            endDate: "2026-12-11"
        });

        const analysis = analyseTreasuryCashBook(report);

        assert.equal(
            analysis.summary.closingBalance,
            "65000.00"
        );

        assert.equal(
            analysis.summary.grossExpenditure,
            "70000.00"
        );

        assert.equal(
            analysis.summary.transactionCount,
            8
        );

        const buffer = await generateTreasuryExcel(report);

        assert.ok(Buffer.isBuffer(buffer));
        assert.ok(buffer.length > 1000);

        assert.equal(
            buffer.subarray(0, 4).toString("hex"),
            "504b0304"
        );

        const outputDirectory = path.resolve(
            __dirname,
            "../backups/development"
        );

        fs.mkdirSync(outputDirectory, {
            recursive: true
        });

        const outputFile = path.join(
            outputDirectory,
            "treasury-excel-test.xlsx"
        );

        fs.writeFileSync(outputFile, buffer);

        console.log("Workbook:", outputFile);
        console.log("File size:", buffer.length, "bytes");
        console.log("Transactions:", report.transactions.length);
        console.log("Cash in:", report.totalCashIn);
        console.log("Cash out:", report.totalCashOut);
        console.log("Closing balance:", report.closingBalance);

        console.log(
            "\nTREASURY EXCEL GENERATION TEST PASSED"
        );

    } finally {
        await pool.end();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

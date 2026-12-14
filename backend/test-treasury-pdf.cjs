const fs = require("node:fs");
const pool = require("./src/db");
const {
    getTreasuryCashBook
} = require("./src/services/treasuryReporting");

const {
    generateTreasuryCashBookPdf
} = require("./src/services/treasuryPdf");

async function main() {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: "2026-11-21",
            endDate: "2026-12-11"
        });

        const pdf = await generateTreasuryCashBookPdf(report);

        const filename =
            "./backups/development/treasury-cashbook-test.pdf";

        fs.writeFileSync(filename, pdf);

        console.log("PDF generated successfully.");
        console.log("Transactions:", report.transactionCount);
        console.log("Opening balance:", report.openingBalance);
        console.log("Total cash in:", report.totalCashIn);
        console.log("Total cash out:", report.totalCashOut);
        console.log("Closing balance:", report.closingBalance);
        console.log("PDF size:", pdf.length, "bytes");
        console.log("Saved to:", filename);

    } finally {
        await pool.end();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

const assert = require("node:assert/strict");
const pool = require("../src/db");

const {
    getTreasuryCashBook
} = require("../src/services/treasuryReporting");

const {
    analyseTreasuryCashBook
} = require("../src/services/treasuryAnalysis");

async function main() {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: "2026-11-21",
            endDate: "2026-12-11"
        });

        const analysis = analyseTreasuryCashBook(report);

        console.log(JSON.stringify(analysis, null, 2));

        assert.equal(analysis.summary.openingBalance, "0.00");
        assert.equal(analysis.summary.bankWithdrawals, "170000.00");
        assert.equal(analysis.summary.grossExpenditure, "70000.00");
        assert.equal(analysis.summary.bankReturns, "35000.00");
        assert.equal(analysis.summary.totalCashIn, "170000.00");
        assert.equal(analysis.summary.totalCashOut, "105000.00");
        assert.equal(analysis.summary.netBankTransferToTreasury, "135000.00");
        assert.equal(analysis.summary.closingBalance, "65000.00");
        assert.equal(analysis.summary.transactionCount, 8);

        assert.equal(analysis.reviewCounts.pending, 4);
        assert.equal(analysis.reviewCounts.reviewed, 2);
        assert.equal(analysis.reviewCounts.queried, 2);

        assert.equal(analysis.expenditureAnalysis.length, 4);
        assert.equal(analysis.reconciled, true);

        console.log("\nALL TREASURY ANALYSIS TESTS PASSED");

    } finally {
        await pool.end();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});


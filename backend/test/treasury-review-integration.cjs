
const assert = require("node:assert/strict");

if (process.env.COOPERATIVE_ENV !== "development") {
    throw new Error(
        "This test must run in development mode."
    );
}

const pool = require("../src/db");

const {
    reviewTransaction,
    submitReconciliation,
    verifyReconciliation
} = require("../src/services/treasuryReview");

const {
    getCashBalance,
    fromKobo
} = require("../src/services/cashCustody");

async function main() {
    try {
        // Verify database isolation.
        const [[identity]] = await pool.query(`
            SELECT DATABASE() AS db,
                   @@port AS port,
                   CURRENT_USER() AS db_user
        `);

        assert.equal(identity.db, "cooperative_dev");
        assert.equal(Number(identity.port), 3306);
        assert.equal(
            identity.db_user,
            "cooperative_dev_user@localhost"
        );

        console.log("PASS: Local database verified.");

        // Retrieve synthetic users.
        const [users] = await pool.query(`
            SELECT user_id, username
            FROM users
            WHERE username IN (
                'dev_treasurer',
                'dev_finsec',
                'dev_president',
                'dev_busassistant'
            )
        `);

        const user = Object.fromEntries(
            users.map(u => [u.username, u.user_id])
        );

        assert.equal(users.length, 4);

        // Retrieve Treasury custody account.
        const [[custody]] = await pool.query(`
            SELECT custody_id, coa_account_id
            FROM cash_custody_accounts
            WHERE custody_code = 'TREASURY'
        `);

        assert.ok(custody);

        const initialBalance = fromKobo(
            await getCashBalance(
                pool, custody.coa_account_id
            )
        );

        assert.equal(initialBalance, "60000.00");

        // Prevent accidental repeated execution.
        const [[existingReviews]] = await pool.query(`
            SELECT COUNT(*) AS total
            FROM treasury_transaction_reviews
        `);

        const [[existingReconciliations]] = await pool.query(`
            SELECT COUNT(*) AS total
            FROM cash_reconciliations
        `);

        assert.equal(Number(existingReviews.total), 0);
        assert.equal(Number(existingReconciliations.total), 0);

        const [transactions] = await pool.query(`
            SELECT transaction_id,
                   transaction_reference,
                   review_status
            FROM treasury_transactions
            WHERE transaction_reference IN (
                'DEV-TRY-002',
                'DEV-TRY-003',
                'DEV-TRY-004'
            )
        `);

        assert.equal(transactions.length, 3);

        const transaction = Object.fromEntries(
            transactions.map(t => [
                t.transaction_reference,
                t.transaction_id
            ])
        );

        // TEST 1: Financial Secretary reviews expenditure.
        const reviewed = await reviewTransaction(
            pool,
            transaction["DEV-TRY-002"],
            {
                decision: "reviewed",
                remarks: "Stationery expenditure verified."
            },
            user.dev_finsec
        );

        assert.equal(reviewed.reviewStatus, "reviewed");

        console.log(
            "PASS: Financial Secretary reviewed expenditure."
        );

        // TEST 2: President queries expenditure.
        const queried = await reviewTransaction(
            pool,
            transaction["DEV-TRY-003"],
            {
                decision: "queried",
                remarks: "Provide supporting meeting receipts."
            },
            user.dev_president
        );

        assert.equal(queried.reviewStatus, "queried");

        console.log(
            "PASS: President queried expenditure."
        );

        // TEST 3: Treasurer cannot review transactions.
        await assert.rejects(
            () => reviewTransaction(
                pool,
                transaction["DEV-TRY-004"],
                { decision: "reviewed" },
                user.dev_treasurer
            ),
            { code: "FORBIDDEN" }
        );

        console.log(
            "PASS: Treasurer cannot review expenditure."
        );

        // TEST 4: Bus Assistant cannot review Treasury.
        await assert.rejects(
            () => reviewTransaction(
                pool,
                transaction["DEV-TRY-004"],
                { decision: "reviewed" },
                user.dev_busassistant
            ),
            { code: "FORBIDDEN" }
        );

        console.log(
            "PASS: Bus Assistant review access denied."
        );

        // TEST 5: Query must contain an explanation.
        await assert.rejects(
            () => reviewTransaction(
                pool,
                transaction["DEV-TRY-004"],
                { decision: "queried", remarks: "" },
                user.dev_finsec
            ),
            { status: 400 }
        );

        console.log(
            "PASS: Query without explanation rejected."
        );

        const date = "2026-12-09";

        // TEST 6: Unexplained cash variance rejected.
        await assert.rejects(
            () => submitReconciliation(
                pool,
                {
                    reconciliationDate: date,
                    physicalBalance: "58000.00"
                },
                user.dev_treasurer
            ),
            { status: 400 }
        );

        console.log(
            "PASS: Unexplained cash shortage rejected."
        );

        // TEST 7: Submit reconciliation with shortage.
        const shortage = await submitReconciliation(
            pool,
            {
                reconciliationDate: date,
                physicalBalance: "58000.00",
                remarks: "Synthetic cash shortage test."
            },
            user.dev_treasurer
        );

        assert.equal(shortage.bookBalance, "60000.00");
        assert.equal(shortage.variance, "-2000.00");
        assert.equal(shortage.status, "submitted");

        console.log(
            "PASS: Cash shortage correctly calculated."
        );

        // TEST 8: Prevent verification of shortage.
        await assert.rejects(
            () => verifyReconciliation(
                pool,
                shortage.reconciliationId,
                { decision: "verified" },
                user.dev_finsec
            ),
            { code: "UNRESOLVED_VARIANCE" }
        );

        console.log(
            "PASS: Unresolved shortage cannot be verified."
        );

        // TEST 9: Financial Secretary queries shortage.
        const queriedReconciliation =
            await verifyReconciliation(
                pool,
                shortage.reconciliationId,
                {
                    decision: "queried",
                    remarks: "Recount and investigate shortage."
                },
                user.dev_finsec
            );

        assert.equal(
            queriedReconciliation.status,
            "queried"
        );

        console.log(
            "PASS: Financial Secretary queried reconciliation."
        );

        // TEST 10: Submit corrected physical cash count.
        const balanced = await submitReconciliation(
            pool,
            {
                reconciliationDate: date,
                physicalBalance: "60000.00",
                remarks: "Synthetic recount completed."
            },
            user.dev_treasurer
        );

        assert.equal(balanced.variance, "0.00");

        console.log(
            "PASS: Balanced reconciliation submitted."
        );

        // TEST 11: President cannot verify reconciliation.
        await assert.rejects(
            () => verifyReconciliation(
                pool,
                balanced.reconciliationId,
                { decision: "verified" },
                user.dev_president
            ),
            { code: "FORBIDDEN" }
        );

        console.log(
            "PASS: Reconciliation verification restricted."
        );

        // TEST 12: Financial Secretary verifies reconciliation.
        const verified = await verifyReconciliation(
            pool,
            balanced.reconciliationId,
            {
                decision: "verified",
                remarks: "Physical cash agrees with ledger."
            },
            user.dev_finsec
        );

        assert.equal(verified.status, "verified");

        console.log(
            "PASS: Balanced reconciliation verified."
        );

        // TEST 13: Prevent duplicate verified reconciliation.
        await assert.rejects(
            () => submitReconciliation(
                pool,
                {
                    reconciliationDate: date,
                    physicalBalance: "60000.00"
                },
                user.dev_treasurer
            ),
            { status: 409 }
        );

        console.log(
            "PASS: Duplicate reconciliation prevented."
        );

        // TEST 14: Verify previous submission retained.
        const [reconciliations] = await pool.query(`
            SELECT reconciliation_id,
                   book_balance,
                   physical_balance,
                   variance,
                   status
            FROM cash_reconciliations
            WHERE custody_id = ?
            ORDER BY reconciliation_id
        `, [custody.custody_id]);

        assert.equal(reconciliations.length, 2);
        assert.equal(
            reconciliations[0].status,
            "superseded"
        );
        assert.equal(
            reconciliations[1].status,
            "verified"
        );

        console.table(reconciliations);

        console.log(
            "PASS: Previous reconciliation retained."
        );

        // TEST 15: Confirm no financial changes.
        const finalBalance = fromKobo(
            await getCashBalance(
                pool, custody.coa_account_id
            )
        );

        assert.equal(finalBalance, initialBalance);

        const [[journals]] = await pool.query(`
            SELECT COUNT(*) AS total
            FROM journal_entries
        `);

        assert.equal(Number(journals.total), 6);

        console.log(
            "PASS: Reviews did not alter financial balances."
        );

        console.log(
            "ALL 15 TREASURY REVIEW TESTS PASSED."
        );

    } finally {
        await pool.end();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

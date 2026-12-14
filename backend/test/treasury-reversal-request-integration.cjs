const pool = require("../src/db");

const {
    requestTreasuryReversal
} = require("../src/services/treasuryReversal");

const assert = require("node:assert/strict");

let passed = 0;
let failed = 0;

async function test(name, operation) {
    try {
        await operation();
        passed++;
        console.log("PASS:", name);
    } catch (error) {
        failed++;
        console.error("FAIL:", name);
        console.error("      ", error.code || "", error.message);
    }
}

async function expectError(operation, expectedCode) {
    await assert.rejects(
        operation,
        error => error.code === expectedCode,
        `Expected error: ${expectedCode}`
    );
}

async function getUserId(username) {
    const [rows] = await pool.query(
        "SELECT user_id FROM users WHERE username = ?",
        [username]
    );

    assert.equal(rows.length, 1);

    return rows[0].user_id;
}

async function financialSnapshot() {
    const [[journals]] = await pool.query(`
        SELECT
            COUNT(DISTINCT j.journal_id) AS journal_count,
            COALESCE(SUM(l.debit), 0) AS total_debits,
            COALESCE(SUM(l.credit), 0) AS total_credits
        FROM journal_entries j
        JOIN journal_line_items l
            ON l.journal_id = j.journal_id
        WHERE j.status = 'posted'
    `);

    const [[treasury]] = await pool.query(`
        SELECT COUNT(*) AS transaction_count
        FROM treasury_transactions
    `);

    const [balances] = await pool.query(`
        SELECT
            a.account_code,
            SUM(l.debit - l.credit) AS balance
        FROM journal_line_items l
        JOIN journal_entries j
            ON j.journal_id = l.journal_id
        JOIN chart_of_accounts a
            ON a.account_id = l.account_id
        WHERE j.status = 'posted'
        GROUP BY a.account_code
        ORDER BY a.account_code
    `);

    return {
        journals,
        treasury,
        balances
    };
}

async function main() {
    const [[database]] = await pool.query(
        "SELECT DATABASE() AS database_name"
    );

    assert.equal(
        process.env.COOPERATIVE_ENV,
        "development"
    );

    assert.equal(
        database.database_name,
        "cooperative_dev"
    );

    console.log(
        "\nVERIFIED LOCAL DATABASE:",
        database.database_name
    );

    const [[existing]] = await pool.query(`
        SELECT COUNT(*) AS total
        FROM treasury_reversal_requests
    `);

    if (Number(existing.total) !== 0) {
        throw new Error(
            "Reversal requests already exist. " +
            "Do not rerun this test without inspection."
        );
    }

    const treasurer = await getUserId("dev_treasurer");
    const finsec = await getUserId("dev_finsec");
    const president = await getUserId("dev_president");
    const busAssistant = await getUserId("dev_busassistant");

    const [[original]] = await pool.query(`
        SELECT
            transaction_id,
            transaction_type,
            amount,
            reversal_of_transaction_id
        FROM treasury_transactions
        WHERE transaction_id = 7
    `);

    assert.ok(original);
    assert.equal(original.transaction_type, "expense");
    assert.equal(String(original.amount), "5000.00");
    assert.equal(original.reversal_of_transaction_id, null);

    const before = await financialSnapshot();

    const payload = {
        originalTransactionId: 7,
        postingDate: "2026-12-11",
        reason: "Development test of controlled expenditure reversal",
        evidenceReference: "DEV-REVERSAL-TEST-001"
    };

    let request;

    console.log("\n=== REVERSAL REQUEST TESTS ===\n");

    await test("R02: Missing reversal reason", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool,
                { ...payload, reason: "" },
                treasurer
            ),
            "INVALID_TEXT"
        );
    });

    await test("R04: President cannot initiate", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool, payload, president
            ),
            "REVERSAL_ACCESS_DENIED"
        );
    });

    await test("R05: Financial Secretary cannot initiate", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool, payload, finsec
            ),
            "REVERSAL_ACCESS_DENIED"
        );
    });

    await test("R06: Bus Assistant cannot initiate", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool, payload, busAssistant
            ),
            "REVERSAL_ACCESS_DENIED"
        );
    });

    await test("R07: Non-existent transaction", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool,
                {
                    ...payload,
                    originalTransactionId: 999999999
                },
                treasurer
            ),
            "TRANSACTION_NOT_FOUND"
        );
    });

    await test("R08: Verified reconciliation protection", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool,
                {
                    ...payload,
                    postingDate: "2026-12-10"
                },
                treasurer
            ),
            "RECONCILIATION_LOCKED"
        );
    });

    await test("R09: Future posting date", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool,
                {
                    ...payload,
                    postingDate: "2099-12-31"
                },
                treasurer
            ),
            "FUTURE_POSTING_DATE"
        );
    });

    if (failed > 0) {
        throw new Error(
            "Preliminary safeguards failed. " +
            "Valid request submission cancelled."
        );
    }

    await test("R01: Valid Treasurer request", async () => {
        request = await requestTreasuryReversal(
            pool,
            payload,
            treasurer
        );

        assert.equal(request.success, true);
        assert.equal(request.status, "pending");
        assert.equal(request.financialImpact, false);
        assert.equal(String(request.amount), "5000.00");

        console.log(request);
    });

    if (!request) {
        throw new Error(
            "Valid reversal request was not created."
        );
    }

    await test("R03: Duplicate pending request", async () => {
        await expectError(
            () => requestTreasuryReversal(
                pool, payload, treasurer
            ),
            "DUPLICATE_REVERSAL_REQUEST"
        );
    });

    await test("R10: Financial balances unchanged", async () => {
        const after = await financialSnapshot();

        assert.deepEqual(after, before);

        console.table(after.balances);
    });

    await test("R11: Approval request created", async () => {
        const [rows] = await pool.query(`
            SELECT *
            FROM approval_requests
            WHERE approval_request_id = ?
        `, [request.approvalRequestId]);

        assert.equal(rows.length, 1);
        assert.equal(rows[0].current_status, "pending");
        assert.equal(rows[0].entity_type, "treasury_reversal");
        assert.equal(String(rows[0].requested_by), String(treasurer));
    });

    await test("R12: Approval action created", async () => {
        const [rows] = await pool.query(`
            SELECT *
            FROM approval_actions
            WHERE approval_request_id = ?
        `, [request.approvalRequestId]);

        assert.equal(rows.length, 1);
        assert.equal(rows[0].action, "submitted");
        assert.equal(String(rows[0].acted_by), String(treasurer));
    });

    await test("R13: Audit history created", async () => {
        const [rows] = await pool.query(`
            SELECT *
            FROM audit_logs
            WHERE entity_type = 'treasury_reversal'
              AND entity_id = ?
              AND action = 'treasury_reversal_requested'
        `, [request.reversalRequestId]);

        assert.equal(rows.length, 1);
    });

    console.log("\n=== FINAL TEST RESULTS ===");

    console.table({
        passed,
        failed,
        total: passed + failed
    });

    console.log("\nREVERSAL REQUEST:", request);

    if (failed > 0) {
        process.exitCode = 1;
    }
}

main()
    .catch(error => {
        console.error("\nTEST STOPPED:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await pool.end();
    });
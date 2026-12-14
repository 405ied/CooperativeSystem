"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

let active;

const routePath = require.resolve("../src/routes/periods");
const dbPath = require.resolve("../src/db");
const mabPath = require.resolve("../src/services/monthlyAccountBook");

const originalLoad = Module._load;

let router;

try {
    Module._load = function(name, parent, isMain) {
        let resolved;

        try {
            resolved = Module._resolveFilename(
                name, parent, isMain
            );
        } catch {
            return originalLoad.call(
                this, name, parent, isMain
            );
        }

        if (resolved === dbPath) {
            return {
                getConnection: async () => active.connection,

                query: async () => {
                    throw new Error("Unexpected direct pool query");
                },

                execute: async () => {
                    throw new Error("Unexpected direct pool execution");
                }
            };
        }

        if (resolved === mabPath) {
            return {
                freezeBook: async (connection, periodId, userId) => {
                    assert.equal(connection, active.connection);
                    assert.equal(periodId, 1);
                    assert.equal(userId, 6);

                    active.events.push("freeze");

                    if (active.options.freezeFailure) {
                        throw Object.assign(
                            new Error("Report does not reconcile"),
                            { status: 409 }
                        );
                    }
                }
            };
        }

        return originalLoad.call(
            this, name, parent, isMain
        );
    };

    router = require(routePath);

} finally {
    Module._load = originalLoad;
}

const handler = router.stack.find(
    layer => layer.route?.path === "/:periodId/close"
).route.stack.at(-1).handle;

function receipt(id, received, allocated) {
    return {
        receipt_id: id,
        receipt_no: "TEST-" + id,
        receipt_date: "2025-10-25",
        received_amount: received,
        allocated_amount: allocated,
        allocation_count: Number(allocated) > 0 ? 1 : 0
    };
}

function verified(overrides = {}) {
    return {
        reconciliation_id: 1,
        reconciliation_date: "2025-11-20",
        book_balance: "1000.00",
        physical_balance: "1000.00",
        variance: "0.00",
        status: "verified",
        submitted_by: 12,
        verified_by: 13,
        verified_at: "2025-11-21 10:00:00",
        ...overrides
    };
}

function balancedJournal(overrides = {}) {
    return {
        journal_id: 1,
        status: "posted",
        line_count: 2,
        debit_total: "1000.00",
        credit_total: "1000.00",
        ...overrides
    };
}

async function close(options = {}) {
    const events = [];
    const unexpected = [];
    const errors = [];

    const period = {
        period_id: 1,
        period_name: "October 2025",
        start_date: "2025-10-21",
        end_date: "2025-11-20",
        status: "open",
        ...options.period
    };

    const custody = {
        custody_id: 1,
        custody_code: "TREASURY",
        custody_name: "Treasurer Cash",
        custody_type: "treasury",
        custodian_user_id: 12,
        coa_account_id: 52,
        account_code: "1011"
    };

    let balanceCalls = 0;

    const connection = {
        beginTransaction: async () => events.push("begin"),
        rollback: async () => events.push("rollback"),
        commit: async () => events.push("commit"),
        release: () => events.push("release"),

        query: async (sql, params = []) => {
            const q = String(sql).replace(/\s+/g, " ").trim();

            if (q === "SET TRANSACTION ISOLATION LEVEL READ COMMITTED") {
                events.push("isolation");
                return [{ affectedRows: 0 }];
            }

            if (
                q.includes("FROM cooperative_periods") &&
                q.includes("FOR UPDATE")
            ) {
                events.push("period-lock");
                assert.deepEqual(params, [1]);

                return [options.periodMissing ? [] : [period]];
            }

            if (q.includes("FROM pending_member_deposits")) {
                events.push("pending-deposits");

                return [options.pendingDeposits ? [{
                    pending_deposit_id: 1,
                    amount: "100.00"
                }] : []];
            }

            if (
                q.includes("FROM receipts") &&
                q.includes("AS pending_count")
            ) {
                events.push("pending-receipts");

                return [[{
                    pending_count: options.pendingReceipts || 0
                }]];
            }

            if (
                q.includes("FROM receipts r") &&
                q.includes("LEFT JOIN receipt_allocations")
            ) {
                events.push("receipt-allocations");

                assert.deepEqual(params, [
                    period.start_date,
                    period.end_date
                ]);

                return [options.receipts || []];
            }

            if (
                q.includes("FROM cash_custody_accounts c") &&
                q.includes("c.custody_code = ?")
            ) {
                events.push("custody-lock");

                assert.ok(q.includes("FOR UPDATE"));
                assert.deepEqual(params, ["TREASURY"]);

                return [options.custodyMissing ? [] : [custody]];
            }

            if (
                q.includes("FROM cash_custody_accounts c") &&
                q.includes("c.custody_code = 'TREASURY'")
            ) {
                events.push("custody-read");

                return [[custody]];
            }

            if (
                q.includes("FROM journal_line_items l") &&
                q.includes("AS balance")
            ) {
                balanceCalls++;

                assert.equal(params[0], custody.coa_account_id);

                const previous = new Date(
                    period.start_date + "T00:00:00Z"
                );

                previous.setUTCDate(previous.getUTCDate() - 1);

                if (balanceCalls === 1) {
                    events.push("opening-balance");

                    assert.equal(
                        params[1],
                        previous.toISOString().slice(0, 10)
                    );

                    return [[{
                        balance: options.opening || "0.00"
                    }]];
                }

                assert.equal(balanceCalls, 2);

                events.push("closing-balance");

                assert.equal(params[1], period.end_date);

                return [[{
                    balance: options.closing || "0.00"
                }]];
            }

            if (
                q.includes("FROM treasury_transactions") &&
                q.includes("AS pending_reviews")
            ) {
                events.push("treasury-reviews");

                return [[{
                    total: options.transactionCount || 0,
                    pending_reviews: options.pendingReviews || 0,
                    queried_reviews: options.queriedReviews || 0
                }]];
            }

            if (q.includes("FROM treasury_reversal_requests r")) {
                events.push("treasury-reversals");

                return [[{
                    total: options.pendingReversals || 0
                }]];
            }

            if (
                q.includes("FROM journal_entries j") &&
                q.includes("AS line_count")
            ) {
                events.push("treasury-journals");

                return [options.journals || []];
            }

            if (q.includes("FROM cash_reconciliations")) {
                events.push("cash-reconciliations");

                return [options.reconciliations || []];
            }

            if (q.startsWith("UPDATE cooperative_periods")) {
                events.push("close-update");

                assert.deepEqual(params, [1]);

                return [{ affectedRows: 1 }];
            }

            if (
                q.startsWith(
                    "INSERT INTO cooperative_period_status_history"
                )
            ) {
                events.push("history");

                assert.deepEqual(params, [
                    1,
                    options.reason ?? "Reviewed final period accounts",
                    6
                ]);

                if (options.historyFailure) {
                    throw new Error("Status history insertion failed");
                }

                return [{ affectedRows: 1 }];
            }

            unexpected.push(q);

            throw new Error("Unexpected SQL: " + q);
        }
    };

    active = {
        connection,
        events,
        options
    };

    let status = 200;
    let body;

    const logger = console.error;

    console.error = (...args) => {
        errors.push(args.map(String).join(" "));
    };

    try {
        await handler(
            {
                params: {
                    periodId: options.periodId ?? 1
                },
                body: {
                    reason:
                        options.reason ??
                        "Reviewed final period accounts"
                },
                user: {
                    userId: 6
                }
            },
            {
                status(value) {
                    status = value;
                    return this;
                },
                json(value) {
                    body = value;
                    return this;
                }
            }
        );
    } finally {
        console.error = logger;
    }

    assert.deepEqual(
        unexpected,
        [],
        "Unexpected database operations"
    );

    assert.equal(
        events.filter(e => e === "release").length,
        1,
        "Connection must be released exactly once"
    );

    return { status, body, events, errors };
}

function success(result) {
    assert.equal(
        result.status,
        200,
        JSON.stringify(result.body)
    );

    assert.equal(result.body.success, true);
    assert.equal(result.body.cooperativePeriod.status, "closed");

    assert.deepEqual(result.events, [
        "isolation",
        "begin",
        "period-lock",
        "pending-deposits",
        "pending-receipts",
        "receipt-allocations",
        "custody-lock",
        "custody-read",
        "opening-balance",
        "closing-balance",
        "treasury-reviews",
        "treasury-reversals",
        "treasury-journals",
        "cash-reconciliations",
        "close-update",
        "history",
        "freeze",
        "commit",
        "release"
    ]);

    assert.deepEqual(result.errors, []);
}

function rejected(result, status, message) {
    assert.equal(
        result.status,
        status,
        JSON.stringify(result.body)
    );

    assert.equal(result.body.success, false);

    if (message) {
        assert.match(result.body.message, message);
    }

    assert.equal(
        result.events.filter(e => e === "rollback").length,
        1
    );

    assert.ok(!result.events.includes("commit"));
    assert.ok(!result.events.includes("close-update"));
    assert.ok(!result.events.includes("history"));
    assert.ok(!result.events.includes("freeze"));
}

function treasuryBlocked(result, code) {
    rejected(result, 409);

    assert.equal(
        result.body.code,
        "PERIOD_CLOSURE_BLOCKED"
    );

    assert.ok(
        result.body.treasuryReadiness.blockers.some(
            blocker => blocker.code === code
        ),
        "Missing expected blocker: " + code
    );
}

function receiptBlocked(result, code) {
    rejected(result, 409);

    assert.equal(
        result.body.code,
        "RECEIPT_ALLOCATION_CLOSURE_BLOCKED"
    );

    assert.ok(
        result.body.receiptAllocationReadiness.blockers.some(
            blocker => blocker.code === code
        )
    );

    assert.ok(!result.events.includes("custody-lock"));
}

test("U01 eligible empty period closes", async () => {
    success(await close());
});

test("U02 missing period ID", async () => {
    rejected(await close({ periodId: 0 }), 400, /valid cooperative period ID/);
});

test("U03 missing closure reason", async () => {
    rejected(await close({ reason: "" }), 400, /reason is required/);
});

test("U04 period not found", async () => {
    rejected(await close({ periodMissing: true }), 404, /not found/);
});

test("U05 already closed period", async () => {
    rejected(await close({
        period: { status: "closed" }
    }), 409, /already closed/);
});

test("U06 pending deposits", async () => {
    rejected(await close({
        pendingDeposits: true
    }), 409, /remain unposted/);
});

test("U07 pending receipts", async () => {
    rejected(await close({
        pendingReceipts: 2
    }), 409, /pending or awaiting posting/);
});

test("U08 fully allocated receipt", async () => {
    success(await close({
        receipts: [receipt(1, "100.00", "100.00")]
    }));
});

test("U09 under-allocated receipt", async () => {
    receiptBlocked(await close({
        receipts: [receipt(1, "100.00", "90.00")]
    }), "UNDER_ALLOCATED_RECEIPTS");
});

test("U10 over-allocated receipt", async () => {
    receiptBlocked(await close({
        receipts: [receipt(1, "100.00", "110.00")]
    }), "OVER_ALLOCATED_RECEIPTS");
});

test("U11 offsetting differences cannot conceal errors", async () => {
    const result = await close({
        receipts: [
            receipt(1, "100.00", "90.00"),
            receipt(2, "100.00", "110.00")
        ]
    });

    receiptBlocked(result, "UNDER_ALLOCATED_RECEIPTS");

    assert.equal(
        result.body.receiptAllocationReadiness.netDifference,
        "0.00"
    );

    assert.equal(
        result.body.receiptAllocationReadiness.absoluteDifference,
        "20.00"
    );

    assert.equal(
        result.body.receiptAllocationReadiness.unbalancedReceiptCount,
        2
    );
});

test("U12 malformed receipt identity", async () => {
    const { analyseReceiptAllocations } = require("../src/services/receiptAllocationReadiness");
    const receipts = [receipt(null, "100.00", "100.00")];
    assert.throws(() => analyseReceiptAllocations(receipts), /Invalid receipt identity/);
    const result = await close({ receipts });
    rejected(result, 500);
    assert.deepEqual(result.body, { success: false, message: "Unable to close cooperative period." });
});

test("U13 missing custody", async () => {
    rejected(await close({
        custodyMissing: true
    }), 409, /Active cash custody account not found/);
});

test("U14 pending Treasury reviews", async () => {
    treasuryBlocked(await close({
        transactionCount: 1,
        pendingReviews: 1
    }), "PENDING_TREASURY_REVIEWS");
});

test("U15 queried Treasury transactions", async () => {
    treasuryBlocked(await close({
        transactionCount: 1,
        queriedReviews: 1
    }), "QUERIED_TREASURY_TRANSACTIONS");
});

test("U16 pending reversals", async () => {
    treasuryBlocked(await close({
        pendingReversals: 1
    }), "PENDING_TREASURY_REVERSALS");
});

test("U17 unposted Treasury journal", async () => {
    treasuryBlocked(await close({
        journals: [balancedJournal({ status: "draft" })]
    }), "UNPOSTED_TREASURY_JOURNALS");
});

test("U18 unbalanced Treasury journal", async () => {
    treasuryBlocked(await close({
        journals: [balancedJournal({
            credit_total: "900.00"
        })]
    }), "INVALID_TREASURY_JOURNALS");
});

test("U19 negative Treasury balance", async () => {
    treasuryBlocked(await close({
        closing: "-100.00"
    }), "NEGATIVE_TREASURY_CASH");
});

test("U20 missing closing reconciliation", async () => {
    treasuryBlocked(await close({
        closing: "1000.00"
    }), "MISSING_CLOSING_RECONCILIATION");
});

test("U21 outstanding reconciliation", async () => {
    treasuryBlocked(await close({
        reconciliations: [verified({
            status: "submitted"
        })]
    }), "OUTSTANDING_CASH_RECONCILIATIONS");
});

test("U22 unresolved closing variance", async () => {
    treasuryBlocked(await close({
        closing: "1000.00",
        reconciliations: [verified({
            physical_balance: "900.00",
            variance: "-100.00"
        })]
    }), "UNRESOLVED_CLOSING_VARIANCE");
});

test("U23 closing ledger mismatch", async () => {
    treasuryBlocked(await close({
        closing: "1100.00",
        reconciliations: [verified()]
    }), "CLOSING_BALANCE_MISMATCH");
});

test("U24 self-verified reconciliation", async () => {
    treasuryBlocked(await close({
        closing: "1000.00",
        reconciliations: [verified({
            verified_by: 12
        })]
    }), "INVALID_RECONCILIATION_VERIFICATION");
});

test("U25 duplicate closing reconciliations", async () => {
    treasuryBlocked(await close({
        closing: "1000.00",
        reconciliations: [
            verified(),
            verified({ reconciliation_id: 2 })
        ]
    }), "DUPLICATE_CLOSING_RECONCILIATION");
});

test("U26 positive verified closing cash", async () => {
    success(await close({
        closing: "1000.00",
        transactionCount: 1,
        journals: [balancedJournal()],
        reconciliations: [verified()]
    }));
});

test("U27 period has not ended", async () => {
    treasuryBlocked(await close({
        period: {
            start_date: "2099-10-21",
            end_date: "2099-11-20"
        }
    }), "PERIOD_NOT_ENDED");
});

test("U28 MAB failure rolls back actual closure sequence", async () => {
    const result = await close({
        freezeFailure: true
    });

    assert.equal(result.status, 409);
    assert.equal(result.body.message, "Report does not reconcile");

    assert.deepEqual(result.events.slice(-5), [
        "close-update",
        "history",
        "freeze",
        "rollback",
        "release"
    ]);

    assert.ok(!result.events.includes("commit"));
});

test("U29 history insertion failure rolls back", async () => {
    const result = await close({
        historyFailure: true
    });

    assert.equal(result.status, 500);

    assert.deepEqual(result.body, { success: false, message: "Unable to close cooperative period." });

    assert.deepEqual(result.events.slice(-4), [
        "close-update",
        "history",
        "rollback",
        "release"
    ]);

    assert.ok(!result.events.includes("freeze"));
    assert.ok(!result.events.includes("commit"));
});

test("U30 superseded reconciliation with verified replacement", async () => {
    success(await close({
        closing: "1000.00",
        reconciliations: [
            verified({ reconciliation_id: 2 }),
            verified({
                reconciliation_id: 1,
                status: "superseded",
                physical_balance: "900.00",
                variance: "-100.00"
            })
        ]
    }));
});
import {
    describe,
    it,
    expect
} from "vitest";

import {
    parseTreasuryMoney,
    parseTreasuryCount,
    isValidTreasuryDate,
    treasuryPeriodEnded,
    treasuryReconciliationRequired,
    treasuryCountSatisfied,
    treasuryClosingReconciliationSatisfied,
    isTreasuryClosureReady
} from "../utils/treasuryClosureReadiness";

import {
    makeTreasuryReadiness,
    makePeriod
} from "./periodFixtures";

function closingRecord(overrides = {}) {
    return {
        reconciliation_id: 101,
        reconciliation_date: "2025-02-20",
        book_balance: "95000.00",
        physical_balance: "95000.00",
        variance: "0.00",
        status: "verified",
        submitted_by: 12,
        verified_by: 13,
        verified_at: "2025-02-21 09:00:00",
        ...overrides
    };
}

function positiveReadiness(overrides = {}) {
    return makeTreasuryReadiness({
        openingBalance: "60000.00",
        closingBalance: "95000.00",
        transactionCount: 5,
        journalCount: 5,
        reconciliationRequired: true,
        latestVerified: closingRecord(),
        closingReconciliation: closingRecord(),
        ...overrides
    });
}

describe("Exact Treasury monetary parsing", () => {
    it.each([
        ["0", 0n],
        ["0.01", 1n],
        ["1000", 100000n],
        ["1000.5", 100050n],
        ["-1000.01", -100001n],
        ["-0.00", 0n],
        [1000, 100000n],
        ["9007199254740993.99", 900719925474099399n]
    ])("parses %s into exact kobo", (value, expected) => {
        expect(parseTreasuryMoney(value)).toBe(expected);
    });

    it.each([
        null,
        undefined,
        "",
        "invalid",
        "1.234",
        "1e6",
        "1,000.00",
        true,
        {},
        [],
        NaN,
        Infinity,
        1000.25,
        9007199254740992
    ])("rejects invalid monetary input %s", value => {
        expect(parseTreasuryMoney(value)).toBeNull();
    });
});

describe("Treasury accounting counts", () => {
    it.each([
        [0, 0],
        [5, 5],
        ["0", 0],
        ["5", 5],
        [9007199254740991, 9007199254740991]
    ])("accepts valid count %s", (value, expected) => {
        expect(parseTreasuryCount(value)).toBe(expected);
    });

    it.each([
        null,
        undefined,
        "",
        "invalid",
        "-1",
        "1.5",
        "1e3",
        -1,
        1.5,
        true,
        {},
        9007199254740992
    ])("rejects invalid count %s", value => {
        expect(parseTreasuryCount(value)).toBeNull();
    });

    it("recognizes a satisfied zero count", () => {
        expect(treasuryCountSatisfied("0")).toBe(true);
    });

    it("recognizes an outstanding count", () => {
        expect(treasuryCountSatisfied(1)).toBe(false);
    });

    it("distinguishes unavailable counts from zero", () => {
        expect(treasuryCountSatisfied(null)).toBeNull();
    });
});

describe("Treasury calendar validation", () => {
    it.each([
        "2025-02-20",
        "2024-02-29",
        "2026-12-31"
    ])("accepts valid date %s", value => {
        expect(isValidTreasuryDate(value)).toBe(true);
    });

    it.each([
        "2025-02-29",
        "2026-02-30",
        "2026-04-31",
        "2026-13-01",
        "2026-00-01",
        "2026-12-00",
        "2026-2-01",
        "20/02/2025",
        "2025-02-20T00:00:00Z",
        null,
        undefined
    ])("rejects invalid date %s", value => {
        expect(isValidTreasuryDate(value)).toBe(false);
    });

    it("does not permit closure on the period-end date", () => {
        expect(treasuryPeriodEnded(
            makeTreasuryReadiness({
                today: "2025-02-20"
            })
        )).toBe(false);
    });

    it("recognizes the day after period end", () => {
        expect(treasuryPeriodEnded(
            makeTreasuryReadiness({
                today: "2025-02-21"
            })
        )).toBe(true);
    });

    it("rejects reversed period dates", () => {
        expect(treasuryPeriodEnded(
            makeTreasuryReadiness({
                startDate: "2025-02-21",
                endDate: "2025-02-20"
            })
        )).toBeNull();
    });
});

describe("Independent reconciliation requirement", () => {
    it("does not require reconciliation for an empty period", () => {
        expect(treasuryReconciliationRequired(
            makeTreasuryReadiness()
        )).toBe(false);
    });

    it.each([
        ["opening balance", { openingBalance: "1.00" }],
        ["closing balance", { closingBalance: "1.00" }],
        ["transactions", { transactionCount: 1 }],
        ["journals", { journalCount: 1 }]
    ])("requires reconciliation for %s", (_, overrides) => {
        expect(treasuryReconciliationRequired(
            makeTreasuryReadiness(overrides)
        )).toBe(true);
    });

    it("does not treat malformed balances as zero", () => {
        expect(treasuryReconciliationRequired(
            makeTreasuryReadiness({
                openingBalance: null
            })
        )).toBeNull();
    });

    it("does not treat missing activity counts as zero", () => {
        expect(treasuryReconciliationRequired(
            makeTreasuryReadiness({
                journalCount: undefined
            })
        )).toBeNull();
    });
});

describe("Closing reconciliation integrity", () => {
    it("accepts independently verified closing cash", () => {
        expect(treasuryClosingReconciliationSatisfied(
            positiveReadiness()
        )).toBe(true);
    });

    it("accepts an empty period without reconciliation", () => {
        expect(treasuryClosingReconciliationSatisfied(
            makeTreasuryReadiness()
        )).toBe(true);
    });

    it("accepts a verified zero closing balance after activity", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({
                closingBalance: "0.00",
                closingReconciliation: closingRecord({
                    book_balance: "0.00",
                    physical_balance: "0.00"
                })
            })
        )).toBe(true);
    });

    it("accepts retained opening cash without new transactions", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({
                openingBalance: "95000.00",
                transactionCount: 0,
                journalCount: 0
            })
        )).toBe(true);
    });

    it.each([
        ["earlier date", {
            reconciliation_date: "2025-02-19"
        }],
        ["later date", {
            reconciliation_date: "2025-02-21"
        }],
        ["invalid status", {
            status: "queried"
        }],
        ["negative physical cash", {
            physical_balance: "-1.00"
        }],
        ["one-kobo shortage", {
            physical_balance: "94999.99"
        }],
        ["one-kobo surplus", {
            physical_balance: "95000.01"
        }],
        ["nonzero variance", {
            variance: "0.01"
        }],
        ["missing book balance", {
            book_balance: null
        }],
        ["missing submitter", {
            submitted_by: null
        }],
        ["missing verifier", {
            verified_by: null
        }],
        ["same officer", {
            verified_by: 12
        }],
        ["same officer with string identity", {
            verified_by: "12"
        }],
        ["invalid verifier identity", {
            verified_by: 0
        }],
        ["missing timestamp", {
            verified_at: null
        }],
        ["invalid timestamp date", {
            verified_at: "2025-02-30 09:00:00"
        }],
        ["invalid timestamp hour", {
            verified_at: "2025-02-21 24:00:00"
        }],
        ["invalid timestamp minute", {
            verified_at: "2025-02-21 09:60:00"
        }],
        ["invalid timestamp second", {
            verified_at: "2025-02-21 09:00:60"
        }]
    ])("rejects reconciliation with %s", (_, overrides) => {
        expect(treasuryClosingReconciliationSatisfied(
            positiveReadiness({
                closingReconciliation: closingRecord(overrides)
            })
        )).toBe(false);
    });
});

describe("Independent Treasury closure authorization", () => {
    it("accepts a consistent empty period", () => {
        expect(isTreasuryClosureReady(
            makeTreasuryReadiness(),
            makePeriod(1)
        )).toBe(true);
    });

    it("accepts a consistent positive cash period", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness(),
            makePeriod(1)
        )).toBe(true);
    });

    it("rejects a closed accounting period", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness(),
            makePeriod(1, { status: "closed" })
        )).toBe(false);
    });

    it("rejects a mismatched period identity", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({ periodId: 2 }),
            makePeriod(1)
        )).toBe(false);
    });

    it("rejects fewer journals than transactions", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({
                transactionCount: 5,
                journalCount: 4
            })
        )).toBe(false);
    });

    it("rejects a reconciliation blocker despite a valid record", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({
                blockers: [{
                    code: "MISSING_CLOSING_RECONCILIATION"
                }]
            })
        )).toBe(false);
    });

    it("accepts exact large reconciled balances", () => {
        const amount = "9007199254740993.99";

        expect(isTreasuryClosureReady(
            positiveReadiness({
                closingBalance: amount,
                closingReconciliation: closingRecord({
                    book_balance: amount,
                    physical_balance: amount
                })
            })
        )).toBe(true);
    });

    it("detects a one-kobo discrepancy in large balances", () => {
        expect(isTreasuryClosureReady(
            positiveReadiness({
                closingBalance: "9007199254740993.99",
                closingReconciliation: closingRecord({
                    book_balance: "9007199254740993.99",
                    physical_balance: "9007199254740993.98"
                })
            })
        )).toBe(false);
    });
});
export function makePeriod(id = 1, overrides = {}) {
    return {
        periodId: id,
        periodName: `Test Period ${id}`,
        periodYear: 2025,
        periodMonth: id,
        startDate: `2025-${String(id).padStart(2, "0")}-21`,
        endDate: `2025-${String(id + 1).padStart(2, "0")}-20`,
        status: "open",
        ...overrides
    };
}

export function makeReceiptReadiness(overrides = {}) {
    return {
        ready: true,
        postedReceiptCount: 0,
        balancedReceiptCount: 0,
        unbalancedReceiptCount: 0,
        underAllocatedCount: 0,
        overAllocatedCount: 0,
        missingAllocationCount: 0,
        totalReceived: "0.00",
        totalAllocated: "0.00",
        netDifference: "0.00",
        totalUnderAllocation: "0.00",
        totalOverAllocation: "0.00",
        absoluteDifference: "0.00",
        blockers: [],
        exceptions: [],
        ...overrides
    };
}

export function makeTreasuryReadiness(overrides = {}) {
    return {
        ready: true,
        today: "2026-12-13",
        startDate: "2025-01-21",
        endDate: "2025-02-20",
        openingBalance: "0.00",
        closingBalance: "0.00",
        transactionCount: 0,
        pendingReviews: 0,
        queriedReviews: 0,
        pendingReversals: 0,
        journalCount: 0,
        unpostedJournals: 0,
        invalidJournals: 0,
        reconciliationRequired: false,
        outstandingReconciliations: 0,
        latestVerified: null,
        closingReconciliation: null,
        blockers: [],
        ...overrides
    };
}

export function makeSummary(period, overrides = {}) {
    return {
        cooperativePeriod: period,
        membership: {
            activeMembers: 10
        },
        developmentLevy: {
            accrued: "3000.00",
            outstanding: "0.00"
        },
        receipts: {
            totalReceived: "0.00",
            pendingCount: 0
        },
        reconciliation: {
            difference: "0.00",
            balanced: true
        },
        closeReadiness: {
            ready: true,
            blockers: [],
            structuredBlockers: [],
            unpostedDeposits: 0,
            receiptAllocation: makeReceiptReadiness(),
            treasury: makeTreasuryReadiness({
                startDate: period.startDate,
                endDate: period.endDate
            })
        },
        ...overrides
    };
}

export function deferred() {
    let resolve;
    let reject;

    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

export function setTestRole(role) {
    localStorage.setItem("user", JSON.stringify({
        userId: 999,
        username: "synthetic-test-user",
        roles: [role]
    }));
}

export function configurePeriodApi(
    api,
    periods,
    summaries = new Map(),
    histories = new Map()
) {
    api.get.mockImplementation(async (url) => {
        if (url === "/periods") {
            return { data: { periods } };
        }

        const match = /^\/periods\/(\d+)\/(summary|history)$/.exec(url);

        if (!match) {
            throw new Error(`Unexpected GET: ${url}`);
        }

        const id = Number(match[1]);
        const period = periods.find(p => p.periodId === id);

        if (!period) {
            throw new Error(`Unknown test period: ${id}`);
        }

        if (match[2] === "summary") {
            return {
                data: {
                    summary: summaries.get(id) || makeSummary(period)
                }
            };
        }

        return {
            data: {
                history: histories.get(id) || []
            }
        };
    });

    api.post.mockImplementation(async (url) => {
        throw new Error(`Unexpected mutation: ${url}`);
    });
}
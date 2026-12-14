import {
    describe,
    it,
    expect,
    vi,
    beforeEach
} from "vitest";

import {
    render,
    screen,
    within
} from "@testing-library/react";

import userEvent from "@testing-library/user-event";

import TreasuryClosureReadiness
    from "../components/periods/TreasuryClosureReadiness";

import Periods from "../pages/Periods";
import api from "../api/api";

import {
    makePeriod,
    makeSummary,
    makeTreasuryReadiness,
    setTestRole,
    configurePeriodApi
} from "./periodFixtures";

vi.mock("../api/api", () => ({
    default: {
        get: vi.fn(),
        post: vi.fn()
    }
}));

vi.mock("../layouts/DashboardLayout", () => ({
    default: ({ children }) => <main>{children}</main>
}));

function verifiedClosing(overrides = {}) {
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
        latestVerified: verifiedClosing(),
        closingReconciliation: verifiedClosing(),
        ...overrides
    });
}

function blockedReadiness(code, message, overrides = {}) {
    return positiveReadiness({
        ready: false,
        blockers: [{ code, message, count: 1 }],
        ...overrides
    });
}

function treasuryPanel() {
    return within(
        screen.getByRole("heading", {
            name: "Treasury Closure Readiness"
        }).closest("section")
    );
}

function metric(label) {
    return within(
        treasuryPanel().getByText(label, {
            exact: true
        }).closest(".allocation-metric")
    );
}

function control(label) {
    return within(
        treasuryPanel().getByText(label, {
            exact: true
        }).closest(".treasury-closure-control")
    );
}

function expectControl(label, status) {
    expect(
        control(label).getByText(status, {
            exact: true
        })
    ).toBeInTheDocument();
}

describe("Treasury financial position", () => {
    it("accepts an empty period", () => {
        render(
            <TreasuryClosureReadiness
                readiness={makeTreasuryReadiness()}
            />
        );

        expect(treasuryPanel().getByText("Ready", {
            exact: true
        })).toBeInTheDocument();

        expectControl(
            "Period-end cash reconciliation",
            "Satisfied"
        );

        expect(treasuryPanel().getByText(
            "Not required for this period"
        )).toBeInTheDocument();
    });

    it("accepts a positive verified closing balance", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness()}
            />
        );

        expect(treasuryPanel().getByText(
            "Treasury accounting closure requirements are satisfied."
        )).toBeInTheDocument();

        expectControl(
            "Period-end cash reconciliation",
            "Satisfied"
        );
    });

    it("displays exact opening and closing balances", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness()}
            />
        );

        expect(metric("Opening cash balance")
            .getByText("\u20A660,000.00"))
            .toBeInTheDocument();

        expect(metric("Closing book balance")
            .getByText("\u20A695,000.00"))
            .toBeInTheDocument();
    });

    it("distinguishes the ledger from an earlier physical cash count", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    latestVerified: verifiedClosing({
                        reconciliation_date: "2025-02-10",
                        book_balance: "65000.00",
                        physical_balance: "65000.00"
                    }),
                    closingReconciliation: null,
                    ready: false
                })}
            />
        );

        expect(metric("Closing book balance")
            .getByText("\u20A695,000.00"))
            .toBeInTheDocument();

        expect(metric("Last verified physical cash")
            .getByText("\u20A665,000.00"))
            .toBeInTheDocument();

        expect(metric("Last verified reconciliation")
            .getByText("10/02/2025"))
            .toBeInTheDocument();
    });

    it("displays closing reconciliation amounts and zero variance", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness()}
            />
        );

        expect(metric("Reconciled book balance")
            .getByText("\u20A695,000.00"))
            .toBeInTheDocument();

        expect(metric("Verified physical cash")
            .getByText("\u20A695,000.00"))
            .toBeInTheDocument();

        expect(metric("Closing variance")
            .getByText("\u20A60.00"))
            .toBeInTheDocument();
    });

    it("preserves large monetary values exactly", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    closingBalance: "9007199254740993.99",
                    ready: false
                })}
            />
        );

        expect(metric("Closing book balance")
            .getByText("\u20A69,007,199,254,740,993.99"))
            .toBeInTheDocument();
    });
});

describe("Treasury accounting checklist", () => {
    it.each([
        [
            "pendingReviews",
            "Executive transaction reviews",
            "PENDING_TREASURY_REVIEWS"
        ],
        [
            "queriedReviews",
            "Executive transaction queries",
            "QUERIED_TREASURY_TRANSACTIONS"
        ],
        [
            "pendingReversals",
            "Reversal requests",
            "PENDING_TREASURY_REVERSALS"
        ],
        [
            "unpostedJournals",
            "Treasury journal posting",
            "UNPOSTED_TREASURY_JOURNALS"
        ],
        [
            "invalidJournals",
            "Treasury journal integrity",
            "INVALID_TREASURY_JOURNALS"
        ],
        [
            "outstandingReconciliations",
            "Outstanding reconciliations",
            "OUTSTANDING_CASH_RECONCILIATIONS"
        ]
    ])("displays outstanding %s", (field, label, code) => {
        render(
            <TreasuryClosureReadiness
                readiness={blockedReadiness(
                    code,
                    "Synthetic outstanding accounting control",
                    { [field]: 1 }
                )}
            />
        );

        expectControl(label, "Outstanding");

        expect(treasuryPanel().getByText(
            "Blocked",
            { exact: true }
        )).toBeInTheDocument();

        expect(treasuryPanel().getByText(
            "Synthetic outstanding accounting control"
        )).toBeInTheDocument();
    });

    it("blocks the period on its closing date", () => {
        render(
            <TreasuryClosureReadiness
                readiness={blockedReadiness(
                    "PERIOD_NOT_ENDED",
                    "The cooperative period has not ended.",
                    { today: "2025-02-20" }
                )}
            />
        );

        expectControl(
            "Accounting period ended",
            "Outstanding"
        );
    });

    it("recognizes an ended accounting period", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    today: "2025-02-21"
                })}
            />
        );

        expectControl(
            "Accounting period ended",
            "Satisfied"
        );
    });

    it("identifies a missing closing reconciliation", () => {
        render(
            <TreasuryClosureReadiness
                readiness={blockedReadiness(
                    "MISSING_CLOSING_RECONCILIATION",
                    "A verified period-end cash reconciliation is required.",
                    { closingReconciliation: null }
                )}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });

    it("identifies a nonzero closing variance", () => {
        render(
            <TreasuryClosureReadiness
                readiness={blockedReadiness(
                    "UNRESOLVED_CLOSING_VARIANCE",
                    "The closing reconciliation contains a cash variance.",
                    {
                        closingReconciliation: verifiedClosing({
                            physical_balance: "94000.00",
                            variance: "-1000.00"
                        })
                    }
                )}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );

        expect(metric("Closing variance")
            .getByText("-\u20A61,000.00"))
            .toBeInTheDocument();
    });

    it("rejects a submitted but unverified closing record", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    ready: false,
                    closingReconciliation: verifiedClosing({
                        status: "submitted"
                    })
                })}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });

    it.each([
        null,
        undefined,
        {},
        { ready: "true", blockers: [] },
        { ready: true, blockers: null }
    ])("warns when Treasury readiness is unavailable", readiness => {
        render(
            <TreasuryClosureReadiness
                readiness={readiness}
            />
        );

        expect(treasuryPanel().getByText(
            /Treasury readiness information is unavailable/
        )).toBeInTheDocument();
    });
});

describe("Treasury visual consistency safeguards", () => {
    it("does not display Ready while executive reviews remain", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    pendingReviews: 1
                })}
            />
        );

        expect(treasuryPanel().queryByText("Ready", {
            exact: true
        })).not.toBeInTheDocument();
    });

    it("rejects a closing reconciliation dated before period end", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    closingReconciliation: verifiedClosing({
                        reconciliation_date: "2025-02-19"
                    })
                })}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });

    it("rejects a reconciliation that disagrees with the closing ledger", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    closingReconciliation: verifiedClosing({
                        book_balance: "94000.00",
                        physical_balance: "94000.00"
                    })
                })}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });

    it("rejects self-verification of closing cash", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    closingReconciliation: verifiedClosing({
                        verified_by: 12
                    })
                })}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });

    it("requires reconciliation despite an incorrect not-required flag", () => {
        render(
            <TreasuryClosureReadiness
                readiness={positiveReadiness({
                    reconciliationRequired: false,
                    closingReconciliation: null
                })}
            />
        );

        expectControl(
            "Period-end cash reconciliation",
            "Outstanding"
        );
    });
});

describe("Treasury readiness and period closure", () => {
    beforeEach(() => {
        api.get.mockReset();
        api.post.mockReset();
        setTestRole("Super Administrator");
    });

    async function showScenario(readiness) {
        const period = makePeriod(1);
        const summary = makeSummary(period);

        summary.closeReadiness.treasury = readiness;

        configurePeriodApi(
            api,
            [period],
            new Map([[1, summary]])
        );

        render(<Periods />);

        await screen.findByRole("heading", {
            name: "Period Status Management"
        });

        const user = userEvent.setup();

        await user.type(
            screen.getByLabelText("Audit reason"),
            "Synthetic Treasury closure verification"
        );

        return screen.getByRole("button", {
            name: "Close period"
        });
    }

    it.each([
        ["empty period", makeTreasuryReadiness()],
        ["verified positive cash", positiveReadiness()]
    ])("permits eligible closure for %s", async (_, readiness) => {
        const button = await showScenario(readiness);

        expect(button).toBeEnabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("blocks Treasury readiness explicitly marked false", async () => {
        const button = await showScenario(
            positiveReadiness({ ready: false })
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        ["pending reviews", { pendingReviews: 1 }],
        ["unresolved queries", { queriedReviews: 1 }],
        ["pending reversals", { pendingReversals: 1 }],
        ["unposted journals", { unpostedJournals: 1 }],
        ["invalid journals", { invalidJournals: 1 }],
        ["outstanding reconciliations", {
            outstandingReconciliations: 1
        }],
        ["negative opening balance", {
            openingBalance: "-1.00"
        }],
        ["negative closing balance", {
            closingBalance: "-1.00"
        }],
        ["period not ended", {
            today: "2025-02-20"
        }],
        ["invalid calendar date", {
            today: "2026-02-30"
        }],
        ["missing closing reconciliation", {
            closingReconciliation: null
        }],
        ["incorrect reconciliation requirement", {
            reconciliationRequired: false,
            closingReconciliation: null
        }],
        ["malformed review count", {
            pendingReviews: "invalid"
        }],
        ["missing journal count", {
            journalCount: undefined
        }],
        ["Treasury blockers remain", {
            blockers: [{
                code: "TEST_BLOCKER",
                message: "Outstanding requirement"
            }]
        }],
        ["missing blockers array", {
            blockers: null
        }],
        ["mismatched period dates", {
            startDate: "2025-01-20"
        }]
    ])("fails closed for contradictory %s", async (_, overrides) => {
        const button = await showScenario(
            positiveReadiness(overrides)
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        ["incorrect closing date", {
            reconciliation_date: "2025-02-19"
        }],
        ["nonzero variance", {
            variance: "0.01"
        }],
        ["physical cash discrepancy", {
            physical_balance: "94999.99"
        }],
        ["ledger mismatch", {
            book_balance: "94000.00",
            physical_balance: "94000.00"
        }],
        ["self-verification", {
            verified_by: 12
        }],
        ["missing verifier", {
            verified_by: null
        }],
        ["missing verification timestamp", {
            verified_at: null
        }],
        ["unverified reconciliation", {
            status: "submitted"
        }]
    ])("blocks closure for %s", async (_, overrides) => {
        const button = await showScenario(
            positiveReadiness({
                closingReconciliation:
                    verifiedClosing(overrides)
            })
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it.each([
        ["opening cash", {
            openingBalance: "1000.00",
            closingBalance: "1000.00"
        }],
        ["transaction activity", {
            transactionCount: 1,
            journalCount: 1
        }],
        ["journal activity", {
            journalCount: 1
        }]
    ])("requires closing reconciliation for %s", async (_, overrides) => {
        const button = await showScenario(
            makeTreasuryReadiness(overrides)
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });
});
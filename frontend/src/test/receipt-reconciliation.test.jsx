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

import ReceiptAllocationReconciliation from "../components/periods/ReceiptAllocationReconciliation";
import ReceiptExceptionRegister from "../components/periods/ReceiptExceptionRegister";
import { formatAllocationMoney } from "../utils/allocationMoney";

import Periods from "../pages/Periods";
import api from "../api/api";

import {
    makePeriod,
    makeSummary,
    makeReceiptReadiness,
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

const underAllocated = {
    receiptId: 1,
    receiptNo: "TEST-001",
    receiptDate: "2025-02-01",
    receivedAmount: "100000.00",
    allocatedAmount: "90000.00",
    difference: "10000.00",
    allocationCount: 1,
    issue: "UNDER_ALLOCATED"
};

const overAllocated = {
    receiptId: 2,
    receiptNo: "TEST-002",
    receiptDate: "2025-02-02",
    receivedAmount: "50000.00",
    allocatedAmount: "60000.00",
    difference: "-10000.00",
    allocationCount: 1,
    issue: "OVER_ALLOCATED"
};

const missingAllocation = {
    receiptId: 3,
    receiptNo: "TEST-003",
    receiptDate: "2025-02-03",
    receivedAmount: "25000.00",
    allocatedAmount: "0.00",
    difference: "25000.00",
    allocationCount: 0,
    issue: "MISSING_ALLOCATIONS"
};

function offsettingReadiness() {
    return makeReceiptReadiness({
        ready: false,
        postedReceiptCount: 2,
        balancedReceiptCount: 0,
        unbalancedReceiptCount: 2,
        underAllocatedCount: 1,
        overAllocatedCount: 1,
        totalReceived: "150000.00",
        totalAllocated: "150000.00",
        netDifference: "0.00",
        totalUnderAllocation: "10000.00",
        totalOverAllocation: "10000.00",
        absoluteDifference: "20000.00",
        exceptions: [
            underAllocated,
            overAllocated
        ]
    });
}

function threeExceptionReadiness() {
    return makeReceiptReadiness({
        ...offsettingReadiness(),
        postedReceiptCount: 3,
        unbalancedReceiptCount: 3,
        underAllocatedCount: 2,
        missingAllocationCount: 1,
        totalReceived: "175000.00",
        totalAllocated: "150000.00",
        netDifference: "25000.00",
        totalUnderAllocation: "35000.00",
        absoluteDifference: "45000.00",
        exceptions: [
            underAllocated,
            overAllocated,
            missingAllocation
        ]
    });
}

function metric(label) {
    const element = screen.getByText(label, {
        exact: true
    });

    return within(
        element.closest(".allocation-metric")
    );
}

describe("Exact receipt currency formatting", () => {
    it.each([
        ["0", "\u20A60.00"],
        ["100000", "\u20A6100,000.00"],
        ["1000.5", "\u20A61,000.50"],
        ["1000.01", "\u20A61,000.01"],
        ["-10000.00", "-\u20A610,000.00"],
        ["9007199254740993.99", "\u20A69,007,199,254,740,993.99"],
        [null, "Unavailable"],
        [undefined, "Unavailable"],
        ["invalid", "Unavailable"],
        ["1.234", "Unavailable"],
        ["1e6", "Unavailable"],
        ["", "Unavailable"]
    ])("formats %s accurately", (value, expected) => {
        expect(formatAllocationMoney(value)).toBe(expected);
    });
});

describe("Receipt allocation reconciliation", () => {
    it("recognizes an empty accounting period", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={makeReceiptReadiness()}
            />
        );

        expect(screen.getByText(
            "No posted receipts require reconciliation in this period."
        )).toBeInTheDocument();
    });

    it("recognizes individually balanced receipts", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={makeReceiptReadiness({
                    postedReceiptCount: 1,
                    balancedReceiptCount: 1,
                    totalReceived: "100000.00",
                    totalAllocated: "100000.00"
                })}
            />
        );

        expect(screen.getByText(
            "All posted receipts are individually balanced."
        )).toBeInTheDocument();

        expect(metric("Balanced receipts")
            .getByText("1")).toBeInTheDocument();
    });

    it("does not treat offsetting discrepancies as balanced", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={offsettingReadiness()}
            />
        );

        expect(screen.getByText("Unbalanced", {
            exact: true
        })).toBeInTheDocument();

        expect(screen.getByText(
            "Unresolved receipt allocation discrepancies prevent period closure."
        )).toBeInTheDocument();
    });

    it("displays equal received and allocated totals", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={offsettingReadiness()}
            />
        );

        expect(metric("Total received")
            .getByText("\u20A6150,000.00"))
            .toBeInTheDocument();

        expect(metric("Total allocated")
            .getByText("\u20A6150,000.00"))
            .toBeInTheDocument();
    });

    it("distinguishes zero net difference from absolute discrepancy", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={offsettingReadiness()}
            />
        );

        expect(metric("Net difference")
            .getByText("\u20A60.00"))
            .toBeInTheDocument();

        expect(metric("Absolute discrepancy")
            .getByText("\u20A620,000.00"))
            .toBeInTheDocument();
    });

    it("displays separate under and over allocation totals", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={offsettingReadiness()}
            />
        );

        expect(metric("Total under-allocation")
            .getByText("\u20A610,000.00"))
            .toBeInTheDocument();

        expect(metric("Total over-allocation")
            .getByText("\u20A610,000.00"))
            .toBeInTheDocument();
    });

    it("includes missing allocations in the under-allocated count", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={threeExceptionReadiness()}
            />
        );

        expect(metric("Under-allocated")
            .getByText("2")).toBeInTheDocument();

        expect(metric("Missing allocations")
            .getByText("1")).toBeInTheDocument();
    });

    it.each([
        null,
        undefined,
        {},
        { ready: "true" }
    ])("warns when reconciliation data is unavailable", readiness => {
        render(
            <ReceiptAllocationReconciliation
                readiness={readiness}
            />
        );

        expect(screen.getByText(
            /Individual receipt reconciliation data is unavailable/
        )).toBeInTheDocument();
    });
});

describe("Receipt exception register", () => {
    it("displays the empty register message", () => {
        render(
            <ReceiptExceptionRegister
                readiness={makeReceiptReadiness()}
            />
        );

        expect(screen.getByText(
            "No individual receipt allocation exceptions were identified."
        )).toBeInTheDocument();
    });

    it("displays all individual exception references", () => {
        render(
            <ReceiptExceptionRegister
                readiness={threeExceptionReadiness()}
            />
        );

        expect(screen.getByText("TEST-001"))
            .toBeInTheDocument();

        expect(screen.getByText("TEST-002"))
            .toBeInTheDocument();

        expect(screen.getByText("TEST-003"))
            .toBeInTheDocument();
    });

    it("preserves negative over-allocation differences", () => {
        render(
            <ReceiptExceptionRegister
                readiness={offsettingReadiness()}
            />
        );

        const row = screen.getByText("TEST-002")
            .closest("tr");

        expect(within(row).getByText(
            "-\u20A610,000.00"
        )).toBeInTheDocument();
    });

    it.each([
        ["UNDER_ALLOCATED", "TEST-001"],
        ["OVER_ALLOCATED", "TEST-002"],
        ["MISSING_ALLOCATIONS", "TEST-003"]
    ])("filters %s exceptions correctly", async (issue, reference) => {
        const user = userEvent.setup();

        render(
            <ReceiptExceptionRegister
                readiness={threeExceptionReadiness()}
            />
        );

        await user.selectOptions(
            screen.getByLabelText("Exception type"),
            issue
        );

        expect(screen.getByText(reference))
            .toBeInTheDocument();

        expect(screen.getByText(
            "Showing 1 of 1 matching exceptions"
        )).toBeInTheDocument();

        for (const other of [
            "TEST-001",
            "TEST-002",
            "TEST-003"
        ]) {
            if (other !== reference) {
                expect(screen.queryByText(other))
                    .not.toBeInTheDocument();
            }
        }
    });

    it("restores all records after removing a filter", async () => {
        const user = userEvent.setup();

        render(
            <ReceiptExceptionRegister
                readiness={threeExceptionReadiness()}
            />
        );

        const filter = screen.getByLabelText("Exception type");

        await user.selectOptions(filter, "OVER_ALLOCATED");
        await user.selectOptions(filter, "ALL");

        expect(screen.getByText(
            "Showing 3 of 3 matching exceptions"
        )).toBeInTheDocument();
    });

    it("handles a filter with no matching records", async () => {
        const user = userEvent.setup();

        render(
            <ReceiptExceptionRegister
                readiness={offsettingReadiness()}
            />
        );

        await user.selectOptions(
            screen.getByLabelText("Exception type"),
            "MISSING_ALLOCATIONS"
        );

        expect(screen.getByText(
            "No exceptions match the selected filter."
        )).toBeInTheDocument();
    });

    it("paginates registers beyond twenty exceptions", async () => {
        const user = userEvent.setup();

        const exceptions = Array.from(
            { length: 45 },
            (_, index) => ({
                ...underAllocated,
                receiptId: index + 1,
                receiptNo: `PAGE-${index + 1}`
            })
        );

        render(
            <ReceiptExceptionRegister
                readiness={makeReceiptReadiness({
                    ready: false,
                    postedReceiptCount: 45,
                    unbalancedReceiptCount: 45,
                    underAllocatedCount: 45,
                    exceptions
                })}
            />
        );

        expect(screen.getByText("Page 1 of 3"))
            .toBeInTheDocument();

        expect(screen.getByRole("button", {
            name: "Previous"
        })).toBeDisabled();

        expect(screen.getByText("PAGE-20"))
            .toBeInTheDocument();

        expect(screen.queryByText("PAGE-21"))
            .not.toBeInTheDocument();

        await user.click(screen.getByRole("button", {
            name: "Next"
        }));

        expect(screen.getByText("Page 2 of 3"))
            .toBeInTheDocument();

        expect(screen.getByText("PAGE-21"))
            .toBeInTheDocument();

        await user.click(screen.getByRole("button", {
            name: "Next"
        }));

        expect(screen.getByText("Page 3 of 3"))
            .toBeInTheDocument();

        expect(screen.getByText(
            "Showing 5 of 45 matching exceptions"
        )).toBeInTheDocument();

        expect(screen.getByText("PAGE-45"))
            .toBeInTheDocument();

        expect(screen.getByRole("button", {
            name: "Next"
        })).toBeDisabled();

        await user.click(screen.getByRole("button", {
            name: "Previous"
        }));

        expect(screen.getByText("Page 2 of 3"))
            .toBeInTheDocument();
    });

    it("resets pagination when the filter changes", async () => {
        const user = userEvent.setup();

        const exceptions = [
            ...Array.from({ length: 25 }, (_, index) => ({
                ...underAllocated,
                receiptId: index + 10,
                receiptNo: `FILTER-${index + 1}`
            })),
            overAllocated
        ];

        render(
            <ReceiptExceptionRegister
                readiness={makeReceiptReadiness({
                    ready: false,
                    postedReceiptCount: 26,
                    unbalancedReceiptCount: 26,
                    exceptions
                })}
            />
        );

        await user.click(screen.getByRole("button", {
            name: "Next"
        }));

        expect(screen.getByText("Page 2 of 2"))
            .toBeInTheDocument();

        await user.selectOptions(
            screen.getByLabelText("Exception type"),
            "OVER_ALLOCATED"
        );

        expect(screen.getByText("Page 1 of 1"))
            .toBeInTheDocument();

        expect(screen.getByText("TEST-002"))
            .toBeInTheDocument();
    });

    it("warns when exception count does not match records", () => {
        render(
            <ReceiptExceptionRegister
                readiness={makeReceiptReadiness({
                    ready: false,
                    unbalancedReceiptCount: 3,
                    exceptions: [underAllocated]
                })}
            />
        );

        expect(screen.getByText(
            /The exception register is incomplete/
        )).toBeInTheDocument();

        expect(screen.queryByRole("table"))
            .not.toBeInTheDocument();
    });

    it.each([
        null,
        undefined,
        { ready: true },
        { ready: "true", exceptions: [] }
    ])("warns when exception information is malformed", readiness => {
        render(
            <ReceiptExceptionRegister
                readiness={readiness}
            />
        );

        expect(screen.getByText(
            /Receipt exception information is unavailable/
        )).toBeInTheDocument();
    });
});

describe("Receipt reconciliation and period closure", () => {
    beforeEach(() => {
        api.get.mockReset();
        api.post.mockReset();
        setTestRole("Super Administrator");
    });

    async function showReceiptScenario(receiptReadiness) {
        const period = makePeriod(1);
        const summary = makeSummary(period);

        summary.closeReadiness.receiptAllocation =
            receiptReadiness;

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
            "Synthetic closure verification"
        );

        return screen.getByRole("button", {
            name: "Close period"
        });
    }

    it("blocks closure despite zero aggregate allocation difference", async () => {
        const button = await showReceiptScenario(
            offsettingReadiness()
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("blocks closure when missing allocations remain", async () => {
        const button = await showReceiptScenario(
            threeExceptionReadiness()
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("permits eligible closure with balanced receipt readiness", async () => {
        const button = await showReceiptScenario(
            makeReceiptReadiness()
        );

        expect(button).toBeEnabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("fails closed when receipt readiness contradicts its exception count", async () => {
        const button = await showReceiptScenario(
            makeReceiptReadiness({
                ready: true,
                postedReceiptCount: 1,
                unbalancedReceiptCount: 1,
                underAllocatedCount: 1,
                totalReceived: "100000.00",
                totalAllocated: "90000.00",
                netDifference: "10000.00",
                totalUnderAllocation: "10000.00",
                absoluteDifference: "10000.00",
                exceptions: [underAllocated]
            })
        );

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });

    it("fails closed when a ready response has an incomplete exception register", async () => {
        const button = await showReceiptScenario(
            makeReceiptReadiness({
                ready: true,
                postedReceiptCount: 1,
                unbalancedReceiptCount: 1,
                exceptions: []
            })
        );

        expect(screen.getByText(
            /The exception register is incomplete/
        )).toBeInTheDocument();

        expect(button).toBeDisabled();
        expect(api.post).not.toHaveBeenCalled();
    });
});
import {
    describe,
    it,
    expect
} from "vitest";

import {
    render,
    screen
} from "@testing-library/react";

import {
    isReceiptClosureReady
} from "../utils/receiptClosureReadiness";

import ReceiptAllocationReconciliation
    from "../components/periods/ReceiptAllocationReconciliation";

import {
    makeReceiptReadiness
} from "./periodFixtures";

function validReadiness(overrides = {}) {
    return makeReceiptReadiness({
        postedReceiptCount: 2,
        balancedReceiptCount: 2,
        totalReceived: "150000.00",
        totalAllocated: "150000.00",
        ...overrides
    });
}

describe("Receipt closure readiness validator", () => {
    it("accepts an empty reconciled period", () => {
        expect(
            isReceiptClosureReady(makeReceiptReadiness())
        ).toBe(true);
    });

    it("accepts fully reconciled receipts", () => {
        expect(
            isReceiptClosureReady(validReadiness())
        ).toBe(true);
    });

    it("accepts exact monetary values beyond safe integer range", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                totalReceived: "9007199254740993.99",
                totalAllocated: "9007199254740993.99"
            }))
        ).toBe(true);
    });

    it("accepts valid string receipt counts", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                postedReceiptCount: "2",
                balancedReceiptCount: "2",
                unbalancedReceiptCount: "0"
            }))
        ).toBe(true);
    });

    it("accepts equivalent decimal representations", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                totalReceived: "150000",
                totalAllocated: "150000.00"
            }))
        ).toBe(true);
    });

    it.each([
        null,
        undefined,
        {},
        { ready: "true" }
    ])("rejects missing or malformed readiness", value => {
        expect(isReceiptClosureReady(value)).toBe(false);
    });

    it.each([
        ["ready", false],
        ["ready", "true"],
        ["postedReceiptCount", -1],
        ["postedReceiptCount", 1.5],
        ["postedReceiptCount", null],
        ["postedReceiptCount", "invalid"],
        ["postedReceiptCount", 9007199254740992],
        ["balancedReceiptCount", 1],
        ["balancedReceiptCount", undefined],
        ["unbalancedReceiptCount", 1],
        ["underAllocatedCount", 1],
        ["overAllocatedCount", 1],
        ["missingAllocationCount", 1],
        ["totalReceived", "-150000.00"],
        ["totalReceived", null],
        ["totalReceived", "150000.001"],
        ["totalReceived", "1.5e5"],
        ["totalReceived", 9007199254740992],
        ["totalReceived", 150000.25],
        ["totalAllocated", "149999.99"],
        ["totalAllocated", undefined],
        ["netDifference", "0.01"],
        ["netDifference", "-0.01"],
        ["netDifference", null],
        ["absoluteDifference", "20000.00"],
        ["totalUnderAllocation", "10000.00"],
        ["totalOverAllocation", "10000.00"],
        ["exceptions", [{}]],
        ["exceptions", null],
        ["blockers", [{}]],
        ["blockers", null]
    ])("rejects invalid %s", (field, value) => {
        expect(
            isReceiptClosureReady(
                validReadiness({ [field]: value })
            )
        ).toBe(false);
    });

    it("rejects positive receipts with zero financial totals", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                totalReceived: "0.00",
                totalAllocated: "0.00"
            }))
        ).toBe(false);
    });

    it("rejects financial totals without posted receipts", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                postedReceiptCount: 0,
                balancedReceiptCount: 0
            }))
        ).toBe(false);
    });

    it("detects a one-kobo discrepancy in large amounts", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                totalReceived: "9007199254740993.99",
                totalAllocated: "9007199254740993.98"
            }))
        ).toBe(false);
    });

    it("rejects offsetting discrepancies despite a zero net difference", () => {
        expect(
            isReceiptClosureReady(validReadiness({
                netDifference: "0.00",
                absoluteDifference: "20000.00",
                totalUnderAllocation: "10000.00",
                totalOverAllocation: "10000.00"
            }))
        ).toBe(false);
    });
});

describe("Receipt readiness visual consistency", () => {
    it("displays Balanced for consistent readiness", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={validReadiness()}
            />
        );

        expect(
            screen.getByText("Balanced", { exact: true })
        ).toBeInTheDocument();
    });

    it("does not display Balanced for contradictory readiness", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={validReadiness({
                    unbalancedReceiptCount: 1
                })}
            />
        );

        expect(
            screen.queryByText("Balanced", { exact: true })
        ).not.toBeInTheDocument();

        expect(
            screen.getByText("Unbalanced", { exact: true })
        ).toBeInTheDocument();
    });

    it("displays an explicit consistency warning", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={validReadiness({
                    exceptions: null
                })}
            />
        );

        expect(
            screen.getByText(
                /Receipt readiness information is inconsistent/
            )
        ).toBeInTheDocument();
    });

    it("does not display a successful reconciliation message for contradictory totals", () => {
        render(
            <ReceiptAllocationReconciliation
                readiness={validReadiness({
                    absoluteDifference: "10000.00"
                })}
            />
        );

        expect(
            screen.queryByText(
                "All posted receipts are individually balanced."
            )
        ).not.toBeInTheDocument();
    });
});
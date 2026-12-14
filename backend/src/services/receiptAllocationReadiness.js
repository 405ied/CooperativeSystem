"use strict";

const {
    toKobo,
    fromKobo,
    validateDate
} = require("./cashCustody");

function allocationError(message, code) {
    const error = new Error(message);
    error.status = 400;
    error.code = code;
    return error;
}

function analyseReceiptAllocations(rows) {
    if (!Array.isArray(rows)) {
        throw new TypeError("Receipt allocation rows must be an array.");
    }

    let totalReceived = 0n;
    let totalAllocated = 0n;
    let totalUnderAllocation = 0n;
    let totalOverAllocation = 0n;

    let balancedReceiptCount = 0;
    let underAllocatedCount = 0;
    let overAllocatedCount = 0;
    let missingAllocationCount = 0;

    const exceptions = [];
    const seen = new Set();

    for (const row of rows) {
        const receiptId = String(row.receipt_id ?? "");

        if (!/^[1-9]\d*$/.test(receiptId)) {
            throw new Error("Invalid receipt identity.");
        }

        if (seen.has(receiptId)) {
            throw new Error(
                `Duplicate receipt in allocation analysis: ${receiptId}`
            );
        }

        seen.add(receiptId);

        const received = toKobo(row.received_amount);
        const allocated = toKobo(row.allocated_amount);

        const allocationCount = Number(row.allocation_count);

        if (
            !Number.isSafeInteger(allocationCount) ||
            allocationCount < 0
        ) {
            throw new Error(
                `Invalid allocation count for receipt ${receiptId}.`
            );
        }

        if (received <= 0n || allocated < 0n) {
            throw new Error(
                `Invalid monetary values for receipt ${receiptId}.`
            );
        }

        if (
            (allocationCount === 0 && allocated !== 0n) ||
            (allocationCount > 0 && allocated <= 0n)
        ) {
            throw new Error(
                `Inconsistent allocation data for receipt ${receiptId}.`
            );
        }

        const difference = received - allocated;

        totalReceived += received;
        totalAllocated += allocated;

        if (difference === 0n) {
            balancedReceiptCount++;
            continue;
        }

        let issue;

        if (difference > 0n) {
            underAllocatedCount++;
            totalUnderAllocation += difference;

            if (allocationCount === 0) {
                missingAllocationCount++;
                issue = "MISSING_ALLOCATIONS";
            } else {
                issue = "UNDER_ALLOCATED";
            }
        } else {
            overAllocatedCount++;
            totalOverAllocation += -difference;
            issue = "OVER_ALLOCATED";
        }

        exceptions.push({
            receiptId,
            receiptNo: row.receipt_no,
            receiptDate: row.receipt_date,
            receivedAmount: fromKobo(received),
            allocatedAmount: fromKobo(allocated),
            difference: fromKobo(difference),
            allocationCount,
            issue
        });
    }

    const netDifference =
        totalReceived - totalAllocated;

    const absoluteDifference =
        totalUnderAllocation + totalOverAllocation;

    const unbalancedReceiptCount = exceptions.length;

    if (
        netDifference !==
        totalUnderAllocation - totalOverAllocation
    ) {
        throw new Error(
            "Receipt allocation control totals do not reconcile."
        );
    }

    if (
        balancedReceiptCount + unbalancedReceiptCount !==
        rows.length
    ) {
        throw new Error(
            "Receipt allocation counts do not reconcile."
        );
    }

    const blockers = [];

    if (underAllocatedCount > 0) {
        blockers.push({
            code: "UNDER_ALLOCATED_RECEIPTS",
            message:
                `${underAllocatedCount} posted receipt(s) are under-allocated.`,
            count: underAllocatedCount,
            amount: fromKobo(totalUnderAllocation)
        });
    }

    if (overAllocatedCount > 0) {
        blockers.push({
            code: "OVER_ALLOCATED_RECEIPTS",
            message:
                `${overAllocatedCount} posted receipt(s) are over-allocated.`,
            count: overAllocatedCount,
            amount: fromKobo(totalOverAllocation)
        });
    }

    return {
        postedReceiptCount: rows.length,
        balancedReceiptCount,
        unbalancedReceiptCount,
        underAllocatedCount,
        overAllocatedCount,
        missingAllocationCount,
        totalReceived: fromKobo(totalReceived),
        totalAllocated: fromKobo(totalAllocated),
        netDifference: fromKobo(netDifference),
        totalUnderAllocation: fromKobo(totalUnderAllocation),
        totalOverAllocation: fromKobo(totalOverAllocation),
        absoluteDifference: fromKobo(absoluteDifference),
        ready: unbalancedReceiptCount === 0,
        blockers,
        exceptions
    };
}

async function getReceiptAllocationReadiness(
    connection,
    period
) {
    if (!connection || !period) {
        throw new TypeError(
            "Database connection and cooperative period are required."
        );
    }

    const startDate = period.start_date;
    const endDate = period.end_date;

    validateDate(startDate);
    validateDate(endDate);

    if (startDate > endDate) {
        throw allocationError(
            "Invalid cooperative period date range.",
            "INVALID_PERIOD_DATES"
        );
    }

    const [rows] = await connection.query(`
        SELECT
            r.receipt_id,
            r.receipt_no,
            DATE_FORMAT(
                r.receipt_date,
                '%Y-%m-%d'
            ) AS receipt_date,
            r.amount AS received_amount,
            COALESCE(
                SUM(ra.amount),
                0.00
            ) AS allocated_amount,
            COUNT(ra.allocation_id) AS allocation_count
        FROM receipts r
        LEFT JOIN receipt_allocations ra
            ON ra.receipt_id = r.receipt_id
        WHERE r.status = 'posted'
          AND r.receipt_date >= ?
          AND r.receipt_date < DATE_ADD(?, INTERVAL 1 DAY)
        GROUP BY
            r.receipt_id,
            r.receipt_no,
            r.receipt_date,
            r.amount
        ORDER BY
            r.receipt_date,
            r.receipt_id
    `, [
        startDate,
        endDate
    ]);

    return {
        startDate,
        endDate,
        ...analyseReceiptAllocations(rows)
    };
}

module.exports = {
    analyseReceiptAllocations,
    getReceiptAllocationReadiness
};
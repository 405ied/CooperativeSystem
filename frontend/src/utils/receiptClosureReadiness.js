function parseMoney(value) {
    if (typeof value !== "string" &&
        typeof value !== "number") {
        return null;
    }

    if (typeof value === "number" &&
        !Number.isSafeInteger(value)) {
        return null;
    }

    const text = String(value);

    if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
        return null;
    }

    const negative = text.startsWith("-");
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ""] = unsigned.split(".");

    const amount =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    return negative ? -amount : amount;
}

function parseCount(value) {
    if (typeof value === "string" &&
        /^\d+$/.test(value)) {
        value = Number(value);
    }

    return Number.isSafeInteger(value) && value >= 0
        ? value
        : null;
}

export function isReceiptClosureReady(readiness) {
    if (!readiness || readiness.ready !== true) {
        return false;
    }

    if (!Array.isArray(readiness.exceptions) ||
        readiness.exceptions.length !== 0 ||
        !Array.isArray(readiness.blockers) ||
        readiness.blockers.length !== 0) {
        return false;
    }

    const posted = parseCount(
        readiness.postedReceiptCount
    );

    const balanced = parseCount(
        readiness.balancedReceiptCount
    );

    if (posted === null ||
        balanced === null ||
        posted !== balanced) {
        return false;
    }

    const zeroCounts = [
        "unbalancedReceiptCount",
        "underAllocatedCount",
        "overAllocatedCount",
        "missingAllocationCount"
    ];

    if (zeroCounts.some(
        field => parseCount(readiness[field]) !== 0
    )) {
        return false;
    }

    const received = parseMoney(
        readiness.totalReceived
    );

    const allocated = parseMoney(
        readiness.totalAllocated
    );

    if (received === null ||
        allocated === null ||
        received < 0n ||
        allocated < 0n ||
        received !== allocated) {
        return false;
    }

    if (posted === 0 && received !== 0n) {
        return false;
    }

    if (posted > 0 && received === 0n) {
        return false;
    }

    const zeroAmounts = [
        "netDifference",
        "absoluteDifference",
        "totalUnderAllocation",
        "totalOverAllocation"
    ];

    if (zeroAmounts.some(
        field => parseMoney(readiness[field]) !== 0n
    )) {
        return false;
    }

    return true;
}
export function parseTreasuryMoney(value) {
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

export function parseTreasuryCount(value) {
    if (typeof value === "string" &&
        /^\d+$/.test(value)) {
        value = Number(value);
    }

    return Number.isSafeInteger(value) && value >= 0
        ? value
        : null;
}

export function isValidTreasuryDate(value) {
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);

    return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

function validIdentity(value) {
    if (typeof value === "number") {
        return Number.isSafeInteger(value) && value > 0;
    }

    return typeof value === "string" &&
        /^[1-9]\d*$/.test(value);
}

function validVerificationTime(value) {
    if (typeof value !== "string") return false;

    const match =
        /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?$/
            .exec(value);

    return Boolean(match) &&
        isValidTreasuryDate(match[1]) &&
        Number(match[2]) < 24 &&
        Number(match[3]) < 60 &&
        Number(match[4]) < 60;
}

export function treasuryPeriodEnded(readiness) {
    if (!readiness ||
        !isValidTreasuryDate(readiness.startDate) ||
        !isValidTreasuryDate(readiness.endDate) ||
        !isValidTreasuryDate(readiness.today) ||
        readiness.startDate > readiness.endDate) {
        return null;
    }

    return readiness.today > readiness.endDate;
}

export function treasuryReconciliationRequired(readiness) {
    if (!readiness) return null;

    const opening = parseTreasuryMoney(
        readiness.openingBalance
    );

    const closing = parseTreasuryMoney(
        readiness.closingBalance
    );

    const transactions = parseTreasuryCount(
        readiness.transactionCount
    );

    const journals = parseTreasuryCount(
        readiness.journalCount
    );

    if (opening === null ||
        closing === null ||
        transactions === null ||
        journals === null) {
        return null;
    }

    return opening !== 0n ||
        closing !== 0n ||
        transactions > 0 ||
        journals > 0;
}

export function treasuryCountSatisfied(value) {
    const count = parseTreasuryCount(value);

    return count === null ? null : count === 0;
}

export function treasuryClosingReconciliationSatisfied(
    readiness
) {
    if (!readiness ||
        !Array.isArray(readiness.blockers)) {
        return null;
    }

    const required =
        treasuryReconciliationRequired(readiness);

    if (required === null ||
        typeof readiness.reconciliationRequired !== "boolean") {
        return null;
    }

    if (readiness.reconciliationRequired !== required) {
        return false;
    }

    const hasReconciliationBlocker =
        readiness.blockers.some(blocker =>
            !blocker ||
            typeof blocker.code !== "string" ||
            /RECONCILIATION|CLOSING_BALANCE|CLOSING_VARIANCE/
                .test(blocker.code)
        );

    if (hasReconciliationBlocker) {
        return false;
    }

    const record = readiness.closingReconciliation;

    if (!required && record === null) {
        return true;
    }

    if (!record ||
        record.status !== "verified" ||
        !isValidTreasuryDate(readiness.endDate) ||
        record.reconciliation_date !== readiness.endDate) {
        return false;
    }

    const closing = parseTreasuryMoney(
        readiness.closingBalance
    );

    const book = parseTreasuryMoney(
        record.book_balance
    );

    const physical = parseTreasuryMoney(
        record.physical_balance
    );

    const variance = parseTreasuryMoney(
        record.variance
    );

    if (closing === null ||
        book === null ||
        physical === null ||
        variance === null ||
        closing < 0n ||
        book < 0n ||
        physical < 0n ||
        book !== closing ||
        physical !== closing ||
        variance !== 0n) {
        return false;
    }

    if (!validIdentity(record.submitted_by) ||
        !validIdentity(record.verified_by) ||
        String(record.submitted_by) ===
            String(record.verified_by) ||
        !validVerificationTime(record.verified_at)) {
        return false;
    }

    return true;
}

export function isTreasuryClosureReady(
    readiness,
    period = null
) {
    if (!readiness ||
        readiness.ready !== true ||
        !Array.isArray(readiness.blockers) ||
        readiness.blockers.length !== 0) {
        return false;
    }

    if (treasuryPeriodEnded(readiness) !== true) {
        return false;
    }

    if (period !== null) {
        if (period.status !== "open" ||
            readiness.startDate !== period.startDate ||
            readiness.endDate !== period.endDate) {
            return false;
        }

        if (readiness.periodId !== undefined &&
            String(readiness.periodId) !==
                String(period.periodId)) {
            return false;
        }
    }

    const opening = parseTreasuryMoney(
        readiness.openingBalance
    );

    const closing = parseTreasuryMoney(
        readiness.closingBalance
    );

    if (opening === null ||
        closing === null ||
        opening < 0n ||
        closing < 0n) {
        return false;
    }

    const transactions = parseTreasuryCount(
        readiness.transactionCount
    );

    const journals = parseTreasuryCount(
        readiness.journalCount
    );

    if (transactions === null ||
        journals === null ||
        journals < transactions) {
        return false;
    }

    const outstandingFields = [
        "pendingReviews",
        "queriedReviews",
        "pendingReversals",
        "unpostedJournals",
        "invalidJournals",
        "outstandingReconciliations"
    ];

    if (outstandingFields.some(
        field =>
            treasuryCountSatisfied(readiness[field]) !== true
    )) {
        return false;
    }

    if (treasuryClosingReconciliationSatisfied(
        readiness
    ) !== true) {
        return false;
    }

    return true;
}
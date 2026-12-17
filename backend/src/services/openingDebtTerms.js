const {
    kobo,
    naira,
    FinancialValidationError
} = require("./shareCapital");

const {
    CHANNELS,
    wholeInstallment
} = require("./monthlyDebt");

const AMOUNT_FIELDS = Object.freeze({
    normal_loan: "normalLoanOutstanding",
    compassion_loan: "compassionLoanOutstanding",
    internal_business: "internalBusinessOutstanding",
    external_business: "externalBusinessOutstanding"
});

function invalid(message, code = "INVALID_OPENING_DEBT_TERM") {
    throw new FinancialValidationError(message, code);
}

function integer(value) {
    if (typeof value !== "number" && typeof value !== "string") {
        return NaN;
    }

    if (typeof value === "string" && !/^\d+$/.test(value.trim())) {
        return NaN;
    }

    return Number(value);
}

function validateOpeningDebtTerms(amounts, terms = {}) {
    if (!terms || typeof terms !== "object" || Array.isArray(terms)) {
        invalid("Repayment terms must be supplied as an object.");
    }

    for (const type of Object.keys(terms)) {
        if (!Object.hasOwn(AMOUNT_FIELDS, type)) {
            invalid("Unknown opening debt category.");
        }
    }

    const schedules = [];

    for (const [type, , , column, label] of CHANNELS) {
        const field = AMOUNT_FIELDS[type];
        const principal = kobo(amounts[field] ?? amounts[column] ?? 0);

        if (principal < 0n) {
            invalid(`${label}: outstanding balance cannot be negative.`);
        }

        if (principal === 0n) continue;

        const term = terms[type];

        if (!term || typeof term !== "object" || Array.isArray(term)) {
            invalid(
                `${label}: enter the remaining repayment term and first period.`,
                "OPENING_DEBT_TERM_REQUIRED"
            );
        }

        const mode = term.repaymentMode ?? "installments";

        if (!["installments", "overdue"].includes(mode)) {
            invalid(`${label}: invalid repayment mode.`);
        }

        if (mode === "overdue" && type !== "external_business") {
            invalid(`${label}: overdue recovery mode is not available.`);
        }

        const months = mode === "overdue"
            ? 0
            : integer(term.remainingMonths);

        if (
            !Number.isSafeInteger(months) ||
            months < (mode === "overdue" ? 0 : 1) ||
            months > 600
        ) {
            invalid(`${label}: enter 1-600 remaining monthly payments.`);
        }

        const firstPeriodId = integer(term.firstPeriodId);

        if (!Number.isSafeInteger(firstPeriodId) || firstPeriodId < 1) {
            invalid(`${label}: select the first repayment period.`);
        }

        if (
            type === "compassion_loan" &&
            (principal + BigInt(months) - 1n) / BigInt(months) > 2000000n
        ) {
            invalid(
                "Compassion-loan monthly repayments cannot exceed NGN 20,000.",
                "COMPASSION_SCHEDULE_REVIEW"
            );
        }

        const monthly = wholeInstallment(principal, months);

        const final = months === 0
            ? principal
            : principal - monthly * BigInt(months - 1);

        schedules.push({
            liabilityType: type,
            principalAtStart: naira(principal),
            repaidAtStart: "0.00",
            remainingMonths: months,
            firstPeriodId,
            repaymentMode: mode,
            monthlyMinimum: Number(naira(monthly)),
            finalPayment: Number(naira(final))
        });
    }

    return schedules;
}

async function verifyOpeningDebtPeriods(
    connection,
    schedules,
    effectiveDate
) {
    const ids = [...new Set(
        schedules.map(s => s.firstPeriodId)
    )].sort((a, b) => a - b);

    for (const id of ids) {
        const [[period]] = await connection.query(
            `SELECT period_id
             FROM cooperative_periods
             WHERE period_id = ?
               AND status = 'open'
               AND end_date >= CURDATE()
               AND end_date >= ?
             FOR UPDATE`,
            [id, effectiveDate]
        );

        if (!period) {
            invalid(
                "The selected first repayment period is closed, expired, or precedes the opening balance.",
                "INVALID_OPENING_DEBT_PERIOD"
            );
        }
    }

    return schedules;
}

module.exports = {
    AMOUNT_FIELDS,
    validateOpeningDebtTerms,
    verifyOpeningDebtPeriods
};

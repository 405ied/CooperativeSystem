const {
    kobo,
    FinancialValidationError
} = require("./shareCapital");

const {
    validateOpeningDebtTerms,
    verifyOpeningDebtPeriods
} = require("./openingDebtTerms");

function invalid(message, code) {
    throw new FinancialValidationError(message, code);
}

function validateStoredOpeningSchedules(opening, rows) {
    if (!opening || opening.status !== "draft") {
        invalid(
            "Only editable opening balances may be posted.",
            "OPENING_DEBT_DRAFT_REQUIRED"
        );
    }

    const terms = {};

    for (const row of rows) {
        if (
            String(row.opening_balance_id) !==
                String(opening.opening_balance_id) ||
            String(row.member_id) !== String(opening.member_id)
        ) {
            invalid(
                "Repayment schedule ownership does not match the opening balance.",
                "OPENING_DEBT_OWNER_MISMATCH"
            );
        }

        if (Object.hasOwn(terms, row.liability_type)) {
            invalid(
                "Duplicate opening debt repayment schedules detected.",
                "DUPLICATE_OPENING_DEBT_SCHEDULE"
            );
        }

        terms[row.liability_type] = {
            remainingMonths: Number(row.remaining_months),
            firstPeriodId: Number(row.first_period_id),
            repaymentMode:
                row.liability_type === "external_business" &&
                Number(row.remaining_months) === 0
                    ? "overdue"
                    : "installments"
        };
    }

    const expected = validateOpeningDebtTerms(opening, terms);

    if (expected.length !== rows.length) {
        invalid(
            "Outstanding balances and repayment schedules do not match. Save the corrected draft before posting.",
            "OPENING_DEBT_SCHEDULE_MISMATCH"
        );
    }

    for (const schedule of expected) {
        const stored = rows.find(
            row => row.liability_type === schedule.liabilityType
        );

        if (
            !stored ||
            kobo(stored.principal_at_start) !==
                kobo(schedule.principalAtStart) ||
            kobo(stored.repaid_at_start) !== 0n
        ) {
            invalid(
                "A repayment schedule no longer matches its outstanding balance. Save the corrected draft before posting.",
                "OPENING_DEBT_PRINCIPAL_MISMATCH"
            );
        }
    }

    return expected;
}

async function verifyOpeningSchedulesForPosting(
    connection,
    opening
) {
    const [rows] = await connection.query(
        `SELECT *
         FROM opening_debt_schedules
         WHERE opening_balance_id = ?
         ORDER BY liability_type
         FOR UPDATE`,
        [opening.opening_balance_id]
    );

    const schedules = validateStoredOpeningSchedules(
        opening,
        rows
    );

    const effectiveDate = opening.effective_date instanceof Date
        ? opening.effective_date.toISOString().slice(0, 10)
        : String(opening.effective_date).slice(0, 10);

    await verifyOpeningDebtPeriods(
        connection,
        schedules,
        effectiveDate
    );

    return schedules;
}

module.exports = {
    validateStoredOpeningSchedules,
    verifyOpeningSchedulesForPosting
};

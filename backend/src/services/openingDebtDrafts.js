const {
    FinancialValidationError
} = require("./shareCapital");

async function readDraftDebtTerms(connection, openingBalanceId) {
    const [rows] = await connection.query(
        `SELECT liability_type, remaining_months,
                first_period_id, version
         FROM opening_debt_schedules
         WHERE opening_balance_id = ?
         ORDER BY liability_type`,
        [openingBalanceId]
    );

    return Object.fromEntries(rows.map(row => [
        row.liability_type,
        {
            remainingMonths: Number(row.remaining_months),
            firstPeriodId: Number(row.first_period_id),
            repaymentMode:
                row.liability_type === "external_business" &&
                Number(row.remaining_months) === 0
                    ? "overdue"
                    : "installments",
            version: Number(row.version)
        }
    ]));
}

async function replaceDraftDebtSchedules(
    connection,
    openingBalanceId,
    memberId,
    schedules,
    userId
) {
    const [[opening]] = await connection.query(
        `SELECT opening_balance_id, member_id, status
         FROM member_opening_balances
         WHERE opening_balance_id = ?
         FOR UPDATE`,
        [openingBalanceId]
    );

    if (
        !opening ||
        Number(opening.member_id) !== Number(memberId) ||
        opening.status !== "draft"
    ) {
        throw new FinancialValidationError(
            "Only editable opening balance drafts may have their repayment schedules replaced.",
            "OPENING_DEBT_DRAFT_REQUIRED"
        );
    }

    const [before] = await connection.query(
        `SELECT *
         FROM opening_debt_schedules
         WHERE opening_balance_id = ?
         FOR UPDATE`,
        [openingBalanceId]
    );

    const retained = new Set(
        schedules.map(schedule => schedule.liabilityType)
    );

    for (const row of before) {
        if (!retained.has(row.liability_type)) {
            await connection.query(
                `DELETE FROM opening_debt_schedules
                 WHERE opening_balance_id = ?
                   AND liability_type = ?`,
                [openingBalanceId, row.liability_type]
            );
        }
    }

    for (const schedule of schedules) {
        await connection.query(
            `INSERT INTO opening_debt_schedules (
                opening_balance_id,
                member_id,
                liability_type,
                principal_at_start,
                repaid_at_start,
                remaining_months,
                first_period_id,
                created_by,
                updated_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                principal_at_start = VALUES(principal_at_start),
                repaid_at_start = VALUES(repaid_at_start),
                remaining_months = VALUES(remaining_months),
                first_period_id = VALUES(first_period_id),
                updated_by = VALUES(updated_by),
                version = version + 1`,
            [
                openingBalanceId,
                memberId,
                schedule.liabilityType,
                schedule.principalAtStart,
                schedule.repaidAtStart,
                schedule.remainingMonths,
                schedule.firstPeriodId,
                userId,
                userId
            ]
        );
    }

    const [after] = await connection.query(
        `SELECT *
         FROM opening_debt_schedules
         WHERE opening_balance_id = ?
         ORDER BY liability_type`,
        [openingBalanceId]
    );

    return { before, after };
}

module.exports = {
    readDraftDebtTerms,
    replaceDraftDebtSchedules
};

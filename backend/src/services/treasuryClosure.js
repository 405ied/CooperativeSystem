const {
    treasuryError,
    toKobo,
    fromKobo,
    validateDate,
    getCashBalance
} = require("./cashCustody");

function nigeriaToday() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function previousDate(date) {
    const value = new Date(
        validateDate(date) + "T00:00:00Z"
    );

    value.setUTCDate(value.getUTCDate() - 1);

    return value.toISOString().slice(0, 10);
}

async function getTreasuryClosureReadiness(
    connection,
    period,
    options = {}
) {
    const startDate = validateDate(period.start_date);
    const endDate = validateDate(period.end_date);
    const today = nigeriaToday();

    if (startDate > endDate) {
        throw treasuryError(
            "Invalid cooperative period dates.",
            409,
            "INVALID_PERIOD_DATES"
        );
    }

    const blockers = [];

    function block(code, message, count = null) {
        blockers.push({ code, message, count });
    }

    if (period.status !== "open") {
        block(
            "PERIOD_NOT_OPEN",
            "The cooperative period is not open."
        );
    }

    if (today <= endDate) {
        block(
            "PERIOD_NOT_ENDED",
            "The cooperative period has not ended."
        );
    }

    const [custodyRows] = await connection.query(`
        SELECT
            c.custody_id,
            c.custody_name,
            c.coa_account_id
        FROM cash_custody_accounts c
        JOIN chart_of_accounts a
            ON a.account_id = c.coa_account_id
        WHERE c.custody_code = 'TREASURY'
          AND c.is_active = 1
          AND a.is_active = 1
          AND a.allow_posting = 1
          AND a.account_type = 'asset'
        ${options.lock ? "FOR UPDATE" : ""}
    `);

    if (custodyRows.length !== 1) {
        throw treasuryError(
            "Treasury cash custody is not configured.",
            409,
            "CUSTODY_NOT_CONFIGURED"
        );
    }

    const custody = custodyRows[0];

    const opening = await getCashBalance(
        connection,
        custody.coa_account_id,
        previousDate(startDate)
    );

    const closing = await getCashBalance(
        connection,
        custody.coa_account_id,
        endDate
    );

    const [[transactions]] = await connection.query(`
        SELECT
            COUNT(*) AS total,
            COALESCE(SUM(
                review_status = 'pending'
            ), 0) AS pending_reviews,
            COALESCE(SUM(
                review_status = 'queried'
            ), 0) AS queried_reviews
        FROM treasury_transactions
        WHERE custody_id = ?
          AND (
              period_id = ?
              OR transaction_date BETWEEN ? AND ?
          )
    `, [
        custody.custody_id,
        period.period_id,
        startDate,
        endDate
    ]);

    const transactionCount = Number(transactions.total);
    const pendingReviews = Number(transactions.pending_reviews);
    const queriedReviews = Number(transactions.queried_reviews);

    if (pendingReviews > 0) {
        block(
            "PENDING_TREASURY_REVIEWS",
            "Treasury transactions await executive review.",
            pendingReviews
        );
    }

    if (queriedReviews > 0) {
        block(
            "QUERIED_TREASURY_TRANSACTIONS",
            "Treasury transaction queries remain unresolved.",
            queriedReviews
        );
    }

    const [[reversals]] = await connection.query(`
        SELECT COUNT(*) AS total
        FROM treasury_reversal_requests r
        JOIN approval_requests a
            ON a.approval_request_id = r.approval_request_id
        JOIN treasury_transactions t
            ON t.transaction_id = r.original_transaction_id
        WHERE t.custody_id = ?
          AND a.current_status = 'pending'
          AND (
              t.period_id = ?
              OR t.transaction_date BETWEEN ? AND ?
              OR r.requested_posting_date BETWEEN ? AND ?
          )
    `, [
        custody.custody_id,
        period.period_id,
        startDate,
        endDate,
        startDate,
        endDate
    ]);

    const pendingReversals = Number(reversals.total);

    if (pendingReversals > 0) {
        block(
            "PENDING_TREASURY_REVERSALS",
            "Treasury reversal requests remain unresolved.",
            pendingReversals
        );
    }

    const [journalRows] = await connection.query(`
        SELECT
            j.journal_id,
            j.status,
            COUNT(l.line_id) AS line_count,
            COALESCE(SUM(l.debit), 0) AS debit_total,
            COALESCE(SUM(l.credit), 0) AS credit_total
        FROM journal_entries j
        LEFT JOIN journal_line_items l
            ON l.journal_id = j.journal_id
        WHERE EXISTS (
            SELECT 1
            FROM treasury_transactions t
            WHERE t.journal_id = j.journal_id
              AND t.custody_id = ?
              AND (
                  t.period_id = ?
                  OR t.transaction_date BETWEEN ? AND ?
              )
        )
        OR (
            j.entry_date BETWEEN ? AND ?
            AND EXISTS (
                SELECT 1
                FROM journal_line_items cl
                WHERE cl.journal_id = j.journal_id
                  AND cl.account_id = ?
            )
        )
        GROUP BY j.journal_id, j.status
    `, [
        custody.custody_id,
        period.period_id,
        startDate,
        endDate,
        startDate,
        endDate,
        custody.coa_account_id
    ]);

    let unpostedJournals = 0;
    let invalidJournals = 0;

    for (const journal of journalRows) {
        if (journal.status !== "posted") {
            unpostedJournals++;
        }

        const debit = toKobo(journal.debit_total);
        const credit = toKobo(journal.credit_total);

        if (
            Number(journal.line_count) < 2 ||
            debit <= 0n ||
            debit !== credit
        ) {
            invalidJournals++;
        }
    }

    if (unpostedJournals > 0) {
        block(
            "UNPOSTED_TREASURY_JOURNALS",
            "Treasury journals remain unposted.",
            unpostedJournals
        );
    }

    if (invalidJournals > 0) {
        block(
            "INVALID_TREASURY_JOURNALS",
            "Treasury journals are incomplete or unbalanced.",
            invalidJournals
        );
    }

    if (opening < 0n || closing < 0n) {
        block(
            "NEGATIVE_TREASURY_CASH",
            "Treasury cash has a negative opening or closing balance."
        );
    }

    const reconciliationRequired =
        transactionCount > 0 ||
        journalRows.length > 0 ||
        opening !== 0n ||
        closing !== 0n;

    const [reconciliations] = await connection.query(`
        SELECT
            reconciliation_id,
            DATE_FORMAT(
                reconciliation_date,
                '%Y-%m-%d'
            ) AS reconciliation_date,
            book_balance,
            physical_balance,
            variance,
            status,
            submitted_by,
            verified_by,
            verified_at
        FROM cash_reconciliations
        WHERE custody_id = ?
          AND (
              period_id = ?
              OR reconciliation_date BETWEEN ? AND ?
          )
        ORDER BY reconciliation_date DESC,
                 reconciliation_id DESC
    `, [
        custody.custody_id,
        period.period_id,
        startDate,
        endDate
    ]);

    const outstanding = reconciliations.filter(r =>
        ["submitted", "queried"].includes(r.status)
    );

    if (outstanding.length > 0) {
        block(
            "OUTSTANDING_CASH_RECONCILIATIONS",
            "Cash reconciliations await resolution.",
            outstanding.length
        );
    }

    const latestVerified = reconciliations.find(
        r => r.status === "verified"
    ) || null;

    const closingRecords = reconciliations.filter(r =>
        r.status === "verified" &&
        r.reconciliation_date === endDate
    );

    const closingReconciliation =
        closingRecords[0] || null;

    if (closingRecords.length > 1) {
        block(
            "DUPLICATE_CLOSING_RECONCILIATION",
            "Multiple verified closing reconciliations exist."
        );
    }

    if (
        reconciliationRequired &&
        !closingReconciliation
    ) {
        block(
            "MISSING_CLOSING_RECONCILIATION",
            "A verified period-end cash reconciliation is required."
        );
    }

    if (closingReconciliation) {
        const r = closingReconciliation;

        if (
            toKobo(r.variance) !== 0n ||
            toKobo(r.book_balance) !==
                toKobo(r.physical_balance)
        ) {
            block(
                "UNRESOLVED_CLOSING_VARIANCE",
                "The closing reconciliation contains a cash variance."
            );
        }

        if (
            toKobo(r.book_balance) !== closing ||
            toKobo(r.physical_balance) !== closing
        ) {
            block(
                "CLOSING_BALANCE_MISMATCH",
                "Verified cash does not agree with the closing ledger."
            );
        }

        if (
            !r.verified_by ||
            !r.verified_at ||
            String(r.verified_by) ===
                String(r.submitted_by)
        ) {
            block(
                "INVALID_RECONCILIATION_VERIFICATION",
                "Independent reconciliation verification is missing."
            );
        }
    }

    return {
        periodId: period.period_id,
        periodName: period.period_name,
        startDate,
        endDate,
        today,
        custodyName: custody.custody_name,
        openingBalance: fromKobo(opening),
        closingBalance: fromKobo(closing),
        transactionCount,
        pendingReviews,
        queriedReviews,
        pendingReversals,
        journalCount: journalRows.length,
        unpostedJournals,
        invalidJournals,
        reconciliationRequired,
        outstandingReconciliations: outstanding.length,
        latestVerified,
        closingReconciliation,
        ready: blockers.length === 0,
        blockers
    };
}

module.exports = {
    getTreasuryClosureReadiness
};

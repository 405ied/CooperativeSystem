const { treasuryError } = require("./cashCustody");

const ELIGIBLE_QUERY = `
    FROM treasury_transactions t

    JOIN journal_entries j
        ON j.journal_id = t.journal_id

    JOIN cash_custody_accounts c
        ON c.custody_id = t.custody_id

    JOIN chart_of_accounts a
        ON a.account_id = c.coa_account_id

    WHERE c.custody_code = 'TREASURY'
      AND c.is_active = 1
      AND a.is_active = 1
      AND a.allow_posting = 1
      AND a.account_type = 'asset'
      AND c.custodian_user_id = ?

      AND t.transaction_type IN (
          'bank_withdrawal',
          'expense',
          'bank_return'
      )

      AND t.reversal_of_transaction_id IS NULL

      AND j.status = 'posted'
      AND j.source_type = 'treasury_transaction'
      AND j.source_id = t.transaction_id
      AND j.entry_date = t.transaction_date
      AND j.reversal_of_journal_id IS NULL

      AND NOT EXISTS (
          SELECT 1
          FROM treasury_transactions r
          WHERE r.reversal_of_transaction_id =
              t.transaction_id
      )

      AND NOT EXISTS (
          SELECT 1
          FROM journal_entries rj
          WHERE rj.reversal_of_journal_id =
              j.journal_id
      )

      AND NOT EXISTS (
          SELECT 1
          FROM treasury_reversal_requests trr
          JOIN approval_requests ar
              ON ar.approval_request_id =
                 trr.approval_request_id
          WHERE trr.original_transaction_id =
                t.transaction_id
            AND ar.current_status IN (
                'pending',
                'approved'
            )
      )
`;

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function nextDate(value) {
    const date = new Date(value + "T00:00:00Z");

    date.setUTCDate(date.getUTCDate() + 1);

    return date.toISOString().slice(0, 10);
}

async function getEligibleReversalTransactions(
    pool,
    filters,
    userId
) {
    filters = filters || {};

    const id = String(userId ?? "");

    if (
        !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n
    ) {
        throw treasuryError(
            "Invalid user ID.",
            400,
            "INVALID_ID"
        );
    }

    const limit = Number(filters.limit ?? 20);
    const offset = Number(filters.offset ?? 0);

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isSafeInteger(offset) ||
        offset < 0
    ) {
        throw treasuryError(
            "Invalid pagination parameters.",
            400,
            "INVALID_PAGINATION"
        );
    }

    if (
        filters.search !== undefined &&
        typeof filters.search !== "string"
    ) {
        throw treasuryError(
            "Invalid search parameter.",
            400,
            "INVALID_SEARCH"
        );
    }

    const search = (filters.search || "").trim();

    if (search.length > 100) {
        throw treasuryError(
            "Search must not exceed 100 characters.",
            400,
            "INVALID_SEARCH"
        );
    }

    const connection = await pool.getConnection();

    try {
        await connection.query(
            "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        );

        await connection.query(
            "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
        );

        const [roles] = await connection.query(`
            SELECT r.role_name
            FROM users u
            JOIN user_roles ur
                ON ur.user_id = u.user_id
            JOIN roles r
                ON r.role_id = ur.role_id
            WHERE u.user_id = ?
              AND u.status = 'active'
              AND r.role_name = 'Treasurer'
        `, [id]);

        if (roles.length === 0) {
            throw treasuryError(
                "Only the Treasurer may request reversals.",
                403,
                "REVERSAL_ACCESS_DENIED"
            );
        }

        const [custodies] = await connection.query(`
            SELECT c.custody_id
            FROM cash_custody_accounts c
            JOIN chart_of_accounts a
                ON a.account_id = c.coa_account_id
            WHERE c.custody_code = 'TREASURY'
              AND c.is_active = 1
              AND a.is_active = 1
              AND a.allow_posting = 1
              AND a.account_type = 'asset'
              AND c.custodian_user_id = ?
        `, [id]);

        if (custodies.length !== 1) {
            throw treasuryError(
                "You are not the assigned Treasury custodian.",
                403,
                "INVALID_CUSTODIAN"
            );
        }

        const custodyId = custodies[0].custody_id;

        let query = ELIGIBLE_QUERY;

        const parameters = [id];

        if (search) {
            query += `
                AND (
                    LOCATE(?, t.transaction_reference) > 0
                    OR LOCATE(?, t.description) > 0
                    OR LOCATE(
                        ?,
                        COALESCE(t.counterparty, '')
                    ) > 0
                )
            `;

            parameters.push(search, search, search);
        }

        const [[count]] = await connection.query(
            "SELECT COUNT(*) AS total " + query,
            parameters
        );

        const [records] = await connection.query(`
            SELECT
                CAST(t.transaction_id AS CHAR)
                    AS transaction_id,
                t.transaction_reference,
                DATE_FORMAT(
                    t.transaction_date,
                    '%Y-%m-%d'
                ) AS transaction_date,
                t.transaction_type,
                t.amount,
                t.description,
                t.counterparty,
                t.review_status,
                CAST(t.journal_id AS CHAR)
                    AS journal_id
            ${query}
            ORDER BY t.transaction_date DESC,
                     t.transaction_id DESC
            LIMIT ? OFFSET ?
        `, [...parameters, limit, offset]);

        const [[latest]] = await connection.query(`
            SELECT DATE_FORMAT(
                MAX(transaction_date),
                '%Y-%m-%d'
            ) AS latest_transaction_date
            FROM treasury_transactions
            WHERE custody_id = ?
        `, [custodyId]);

        const [[protection]] = await connection.query(`
            SELECT DATE_FORMAT(
                MAX(reconciliation_date),
                '%Y-%m-%d'
            ) AS latest_verified_reconciliation
            FROM cash_reconciliations
            WHERE custody_id = ?
              AND status = 'verified'
        `, [custodyId]);

        const today = todayInNigeria();

        const minimumDate = [
            latest.latest_transaction_date,
            protection.latest_verified_reconciliation
                ? nextDate(
                    protection.latest_verified_reconciliation
                )
                : null
        ].filter(Boolean).sort().at(-1) || null;

        const [periods] = await connection.query(`
            SELECT
                period_id,
                period_name,
                DATE_FORMAT(start_date, '%Y-%m-%d')
                    AS start_date,
                DATE_FORMAT(end_date, '%Y-%m-%d')
                    AS end_date
            FROM cooperative_periods
            WHERE status = 'open'
              AND start_date <= ?
            ORDER BY start_date
        `, [today]);

        const postingWindows = periods.map(period => ({
            periodId: period.period_id,
            periodName: period.period_name,
            startDate: [
                period.start_date,
                minimumDate
            ].filter(Boolean).sort().at(-1),
            endDate: [
                period.end_date,
                today
            ].sort()[0]
        })).filter(
            period => period.startDate <= period.endDate
        );

        await connection.commit();

        return {
            records,
            pagination: {
                limit,
                offset,
                total: Number(count.total)
            },
            postingControls: {
                today,
                latestTransactionDate:
                    latest.latest_transaction_date,
                latestVerifiedReconciliation:
                    protection.latest_verified_reconciliation,
                minimumPostingDate: minimumDate,
                postingWindows,
                canSubmit: postingWindows.length > 0
            }
        };

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

module.exports = {
    getEligibleReversalTransactions
};

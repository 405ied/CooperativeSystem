const { treasuryError } = require("./cashCustody");

const ALLOWED_ROLES = [
    "Super Administrator",
    "Treasurer",
    "Financial Secretary",
    "President"
];

async function assertReadAccess(connection, userId) {
    const id = String(userId ?? "");

    if (!/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n) {
        throw treasuryError(
            "Invalid user ID.",
            400,
            "INVALID_ID"
        );
    }

    const [rows] = await connection.query(`
        SELECT DISTINCT r.role_name
        FROM users u
        JOIN user_roles ur
            ON ur.user_id = u.user_id
        JOIN roles r
            ON r.role_id = ur.role_id
        WHERE u.user_id = ?
          AND u.status = 'active'
    `, [id]);

    const roles = rows.map(row => row.role_name);

    if (!roles.some(role => ALLOWED_ROLES.includes(role))) {
        throw treasuryError(
            "You are not authorised to view Treasury reversals.",
            403,
            "REVERSAL_ACCESS_DENIED"
        );
    }
}

const BASE_QUERY = `
    SELECT
        trr.reversal_request_id,
        trr.original_transaction_id,
        trr.approval_request_id,
        trr.reversal_transaction_id,

        ar.request_reference,
        ar.current_status AS status,
        ar.requested_by,
        ar.requested_at,

        requester.full_name AS requested_by_name,

        DATE_FORMAT(
            trr.requested_posting_date,
            '%Y-%m-%d'
        ) AS requested_posting_date,

        trr.reason,
        trr.evidence_reference,

        original.transaction_reference
            AS original_reference,

        DATE_FORMAT(
            original.transaction_date,
            '%Y-%m-%d'
        ) AS original_date,

        original.transaction_type
            AS original_transaction_type,

        original.amount AS original_amount,
        original.description AS original_description,
        original.counterparty AS original_counterparty,
        original.journal_id AS original_journal_id,

        original.review_status
            AS original_review_status,

        reversal.transaction_reference
            AS reversal_reference,

        DATE_FORMAT(
            reversal.transaction_date,
            '%Y-%m-%d'
        ) AS reversal_posting_date,

        reversal.journal_id AS reversal_journal_id,

        trr.created_at

    FROM treasury_reversal_requests trr

    JOIN approval_requests ar
        ON ar.approval_request_id =
           trr.approval_request_id

    JOIN treasury_transactions original
        ON original.transaction_id =
           trr.original_transaction_id

    JOIN cash_custody_accounts custody
        ON custody.custody_id = original.custody_id

    JOIN users requester
        ON requester.user_id = ar.requested_by

    LEFT JOIN treasury_transactions reversal
        ON reversal.transaction_id =
           trr.reversal_transaction_id

    WHERE ar.entity_type = 'treasury_reversal'
      AND custody.custody_code = 'TREASURY'
`;

async function getTreasuryReversalRequests(
    pool,
    filters,
    userId
) {
    filters = filters || {};

    const connection = await pool.getConnection();

    try {
        await connection.query(
            "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        );

        await connection.query(
            "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
        );

        await assertReadAccess(connection, userId);

        const allowedStatuses = [
            "pending",
            "approved",
            "rejected",
            "cancelled"
        ];

        const status = filters.status || "all";

        if (
            status !== "all" &&
            !allowedStatuses.includes(status)
        ) {
            throw treasuryError(
                "Invalid reversal status filter.",
                400,
                "INVALID_STATUS"
            );
        }

        const limit = Number(filters.limit ?? 100);
        const offset = Number(filters.offset ?? 0);

        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 500 ||
            !Number.isSafeInteger(offset) ||
            offset < 0
        ) {
            throw treasuryError(
                "Invalid pagination parameters.",
                400,
                "INVALID_PAGINATION"
            );
        }

        let query = BASE_QUERY;
        const parameters = [];

        if (status !== "all") {
            query += " AND ar.current_status = ?";
            parameters.push(status);
        }

        const [[count]] = await connection.query(
            `SELECT COUNT(*) AS total FROM (${query}) q`,
            parameters
        );

        query += `
            ORDER BY trr.created_at DESC,
                     trr.reversal_request_id DESC
            LIMIT ? OFFSET ?
        `;

        parameters.push(limit, offset);

        const [records] = await connection.query(
            query,
            parameters
        );

        const [counts] = await connection.query(`
            SELECT
                ar.current_status AS status,
                COUNT(*) AS total
            FROM treasury_reversal_requests trr
            JOIN approval_requests ar
                ON ar.approval_request_id =
                   trr.approval_request_id
            JOIN treasury_transactions original
                ON original.transaction_id =
                   trr.original_transaction_id
            JOIN cash_custody_accounts custody
                ON custody.custody_id =
                   original.custody_id
            WHERE ar.entity_type = 'treasury_reversal'
              AND custody.custody_code = 'TREASURY'
            GROUP BY ar.current_status
        `);

        const summary = {
            pending: 0,
            approved: 0,
            rejected: 0,
            cancelled: 0
        };

        for (const row of counts) {
            summary[row.status] = Number(row.total);
        }

        summary.total =
            summary.pending +
            summary.approved +
            summary.rejected +
            summary.cancelled;

        await connection.commit();

        return {
            summary,
            records,
            pagination: {
                limit,
                offset,
                total: Number(count.total)
            }
        };

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

async function getTreasuryReversalDetails(
    pool,
    reversalRequestId,
    userId
) {
    const id = String(reversalRequestId ?? "");

    if (!/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n) {
        throw treasuryError(
            "Invalid reversal request ID.",
            400,
            "INVALID_ID"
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

        await assertReadAccess(connection, userId);

        const [records] = await connection.query(
            BASE_QUERY +
            " AND trr.reversal_request_id = ?",
            [id]
        );

        if (records.length !== 1) {
            throw treasuryError(
                "Reversal request not found.",
                404,
                "REVERSAL_REQUEST_NOT_FOUND"
            );
        }

        const request = records[0];

        const [history] = await connection.query(`
            SELECT
                aa.approval_action_id,
                aa.step_no,
                aa.action,
                aa.acted_by,
                u.full_name AS acted_by_name,
                aa.acted_at,
                aa.comments
            FROM approval_actions aa
            JOIN users u
                ON u.user_id = aa.acted_by
            WHERE aa.approval_request_id = ?
            ORDER BY
                aa.acted_at,
                aa.approval_action_id
        `, [request.approval_request_id]);

        const [originalJournalLines] =
            await connection.query(`
                SELECT
                    l.line_id,
                    a.account_code,
                    a.account_name,
                    l.description,
                    l.debit,
                    l.credit
                FROM journal_line_items l
                JOIN chart_of_accounts a
                    ON a.account_id = l.account_id
                WHERE l.journal_id = ?
                ORDER BY l.line_id
            `, [request.original_journal_id]);

        let reversalJournalLines = [];

        if (request.reversal_journal_id) {
            [reversalJournalLines] =
                await connection.query(`
                    SELECT
                        l.line_id,
                        a.account_code,
                        a.account_name,
                        l.description,
                        l.debit,
                        l.credit
                    FROM journal_line_items l
                    JOIN chart_of_accounts a
                        ON a.account_id = l.account_id
                    WHERE l.journal_id = ?
                    ORDER BY l.line_id
                `, [request.reversal_journal_id]);
        }

        await connection.commit();

        return {
            request,
            history,
            originalJournalLines,
            reversalJournalLines
        };

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

module.exports = {
    getTreasuryReversalRequests,
    getTreasuryReversalDetails
};